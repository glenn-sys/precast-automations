// Reads the live Production Board from SharePoint. Read only: nothing here can change or save a file.
// Needs Precast's admin approval for the app to read SharePoint files (Microsoft Graph, Sites.Read.All).
// Settings (in Azure, never in this repo):
//   BOARD_SHAREPOINT_URL   the workbook's address, as copied from the browser
//   REO_SHAREPOINT_URL     the Reo Digital Planning Board's address (for Import from SharePoint on /load)
//   GRAPH_CLIENT_SECRET    optional: a secret for the app registration (GRAPH_CLIENT_ID). Without it, the app's own Azure identity is used.
const GRAPH = 'https://graph.microsoft.com/v1.0';
const TENANT = process.env.GRAPH_TENANT_ID || '1952a943-42cf-4ced-bc6d-0aba5682af09';
const CLIENT_ID = process.env.GRAPH_CLIENT_ID || '4052a8f0-f337-4b5c-9210-b59428a6daeb';

let token = null;
let found = null; // { driveId, itemId, name } once the file has been found

async function getToken() {
  if (token && token.expires > Date.now() + 60000) return token.value;
  let r;
  if (process.env.GRAPH_CLIENT_SECRET) {
    r = await fetch('https://login.microsoftonline.com/' + TENANT + '/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID, client_secret: process.env.GRAPH_CLIENT_SECRET,
        scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials'
      })
    });
  } else if (process.env.IDENTITY_ENDPOINT) {
    r = await fetch(process.env.IDENTITY_ENDPOINT + '?resource=https://graph.microsoft.com&api-version=2019-08-01',
      { headers: { 'X-IDENTITY-HEADER': process.env.IDENTITY_HEADER || '' } });
  } else {
    throw new Error('No way to sign in to Microsoft from here (runs only in Azure).');
  }
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('Microsoft sign-in for the app failed: ' + (j.error_description || j.error || r.status));
  const secs = Number(j.expires_in) || 3000;
  token = { value: j.access_token, expires: Date.now() + secs * 1000 };
  return token.value;
}

async function graph(pathOrUrl, asBuffer) {
  const t = await getToken();
  const r = await fetch(pathOrUrl.indexOf('https://') === 0 ? pathOrUrl : GRAPH + pathOrUrl, { headers: { Authorization: 'Bearer ' + t } });
  if (r.status === 401 || r.status === 403) {
    const e = new Error('The app isn\'t allowed to read SharePoint yet. This needs the admin approval.');
    e.code = 'not_allowed';
    throw e;
  }
  if (!r.ok) {
    let msg = '';
    try { const j = await r.json(); msg = j.error && j.error.message ? j.error.message : ''; } catch (e2) { /* not JSON */ }
    const e = new Error('SharePoint said ' + r.status + (msg ? ': ' + msg : ''));
    e.status = r.status;
    throw e;
  }
  return asBuffer ? Buffer.from(await r.arrayBuffer()) : r.json();
}

function shareId(url) {
  return 'u!' + Buffer.from(url, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

// Find the file: first as a link, then by searching the site for its file name.
async function findFile(url) {
  try {
    const it = await graph('/shares/' + shareId(url) + '/driveItem?$select=id,name,parentReference');
    return { driveId: it.parentReference.driveId, itemId: it.id, name: it.name };
  } catch (e) {
    if (e.code === 'not_allowed') throw e;
  }
  const u = new URL(url);
  // A share link copied from the address bar starts /:x:/r/sites/...; the site path is the same without that prefix.
  u.pathname = u.pathname.replace(/^\/:[a-z]:\/[a-z]\//, '/');
  const site = (u.pathname.match(/^\/sites\/[^/]+/) || [])[0];
  const fileName = u.searchParams.get('file') || decodeURIComponent(u.pathname.split('/').pop());
  const docId = (u.searchParams.get('sourcedoc') || '').replace(/[{}]/g, '').toLowerCase();
  if (!site || !fileName) throw new Error('Can\'t work out the site or file name from the SharePoint address.');
  const s = await graph('/sites/' + u.hostname + ':' + site + '?$select=id');
  const hits = await graph('/sites/' + s.id + "/drive/root/search(q='" + encodeURIComponent(fileName.replace(/'/g, "''")) + "')?$select=id,name,parentReference,sharepointIds,file");
  const files = (hits.value || []).filter(function (h) { return h.file && h.name === fileName; });
  if (files.length === 0) throw new Error('Couldn\'t find "' + fileName + '" in SharePoint.');
  const exact = files.filter(function (h) { return h.sharepointIds && String(h.sharepointIds.listItemUniqueId || '').toLowerCase() === docId; })[0];
  const it = exact || files[0];
  return { driveId: it.parentReference.driveId, itemId: it.id, name: it.name };
}

// Returns { unchanged: true } if the file hasn't changed since lastModified, otherwise { buffer, modified, name }.
async function fetchBoardFile(lastModified, retried) {
  const url = process.env.BOARD_SHAREPOINT_URL;
  if (!url) throw new Error('No SharePoint address set (BOARD_SHAREPOINT_URL).');
  if (!found) found = await findFile(url);
  let meta;
  try {
    meta = await graph('/drives/' + found.driveId + '/items/' + found.itemId + '?$select=id,name,lastModifiedDateTime,size');
  } catch (e) {
    if (e.status === 404 && !retried) { found = null; return fetchBoardFile(lastModified, true); }
    throw e;
  }
  const modified = meta.lastModifiedDateTime;
  if (lastModified && modified && new Date(modified).getTime() === new Date(lastModified).getTime()) return { unchanged: true, modified: modified, name: meta.name };
  const buffer = await graph('/drives/' + found.driveId + '/items/' + found.itemId + '/content', true);
  return { buffer: buffer, modified: modified, name: meta.name };
}

// Any other workbook by its SharePoint address (read only). Used for the Reo Digital Planning Board (REO_SHAREPOINT_URL).
const foundByUrl = {};
// Returns { unchanged: true } if it hasn't changed since lastModified.
async function fetchFileByUrl(url, lastModified, retried) {
  if (!url) throw new Error('No SharePoint address set.');
  if (!foundByUrl[url]) foundByUrl[url] = await findFile(url);
  const f = foundByUrl[url];
  let meta;
  try {
    meta = await graph('/drives/' + f.driveId + '/items/' + f.itemId + '?$select=id,name,lastModifiedDateTime,size');
  } catch (e) {
    if (e.status === 404 && !retried) { delete foundByUrl[url]; return fetchFileByUrl(url, lastModified, true); }
    throw e;
  }
  if (lastModified && meta.lastModifiedDateTime === lastModified) return { unchanged: true };
  const buffer = await graph('/drives/' + f.driveId + '/items/' + f.itemId + '/content', true);
  return { buffer: buffer, modified: meta.lastModifiedDateTime, name: meta.name };
}

module.exports = { fetchBoardFile: fetchBoardFile, fetchFileByUrl: fetchFileByUrl };
