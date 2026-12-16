// The reasons a panel gets reworked: the same list as the "Lists" tab of the Reo Digital Planning Board (copied 16 Dec 2026).
// The workbook lets someone pick a heading by mistake ("3. Drawings and specifications"); here the headings can't be picked.
const GROUPS = [
  { name: 'Steel placement and dimensions', items: ['Detail sheet wrong', 'Tied incorrectly', 'Bars installed in the wrong position', 'Incorrect bar spacing',
    'Incorrect bar size or diameter', 'Wrong bar shape or bend configuration', 'Incorrect bar lengths', 'Bars installed in the wrong orientation', 'Missing reinforcing bars',
    'Extra bars installed', 'Incorrect lap lengths or lap locations', 'Incorrect starter bars or dowels', 'Incorrect concrete cover', 'Cage built to incorrect dimensions',
    'Cage out of square or twisted', 'Cage height or width outside tolerance'] },
  { name: 'Tying and cage assembly', items: ['Bars not tied securely', 'Missed ties or loose connections', 'Insufficient tying, causing cage movement',
    'Incorrect tying pattern or tie locations', 'Cage not rigid enough to maintain its shape', 'Bars displaced during tying', 'Sections dismantled and rebuilt due to incorrect assembly',
    'Incorrect connections between cage sections', 'Components assembled in the wrong order', 'Unnecessary cutting or bending to make bars fit',
    'Repeated adjustments due to incorrect initial set-out'] },
  { name: 'Drawings and specifications', items: ['Outdated drawing revision used', 'Incorrect interpretation of reinforcement drawings', 'Missing bars or components',
    'Incorrect reinforcement configuration', 'Incorrect links, stirrups or ligatures', 'Incorrect bar marks or identification', 'Specified tolerances not met',
    'Incorrect reinforcement around openings or penetrations', 'Drawing discrepancies not identified before starting', 'Cage requires modification following QA inspection'] },
  { name: 'Cast-in items and precast requirements', items: ['Incorrect lifting anchors or lifters installed', 'Lifting anchors in the wrong position or orientation',
    'Incorrect anchor type or capacity', 'Missing cast-in plates, ferrules or inserts', 'Cast-in items incorrectly positioned', 'Incorrect reinforcement around lifting anchors or inserts',
    'Incorrect reinforcement around openings or recesses', 'Insufficient clearance around cast-in items', 'Reinforcement clashes with ferrules, bolts or embedded components',
    'Cage does not fit the mould', 'Cage fouls shutters or internal mould components', 'Incorrect starter bar projections'] },
  { name: 'Spacers, cover and support', items: ['Missing cover blocks or spacers', 'Incorrect spacer type or size', 'Spacers incorrectly positioned',
    'Spacers not secured and falling off during handling', 'Cage too close to the mould face', 'Cage too far from the mould face', 'Insufficient support causing cage sagging',
    'Cage moves during crane lifting or placement', 'Reinforcement contacts the mould or shutter', 'Insufficient clearance between reinforcement layers'] },
  { name: 'Cutting, bending and material preparation', items: ['Bars cut to the wrong length', 'Incorrect quantities cut', 'Bars bent to the wrong angle or dimensions',
    'Incorrect bar shape produced from bending schedule', 'Wrong steel grade or diameter supplied', 'Incorrect bar marks mixed together', 'Unnecessary cutting or bending due to poor planning',
    'Material damaged during handling', 'Incorrect prefabricated components supplied', 'Bars require replacement due to incorrect preparation'] },
  { name: 'Handling, lifting and transport', items: ['Cage damaged while being moved', 'Cage distorted during crane lifting', 'Ties breaking during handling',
    'Cage bending or sagging due to inadequate support', 'Incorrect lifting points used', 'Cage catches on moulds, shutters or equipment',
    'Cage requires straightening or retying after relocation', 'Cage damaged during storage', 'Cage requires repairs after transport to casting area'] },
  { name: 'QA inspection and corrective work', items: ['Cage fails initial reinforcement inspection', 'Incorrect bar spacing identified by QA', 'Concrete cover requirements not met',
    'Missing or incorrect reinforcement identified', 'Incorrect laps or anchorage lengths', 'Missing cast-in components', 'Cage dimensions outside tolerance',
    'Loose ties or inadequate cage rigidity', 'Rework completed but not reinspected', 'Cage moved to the next stage before inspection and requires correction',
    'Missing inspection records, photos or sign-offs require checks to be repeated'] }
];
const ALL = {};
GROUPS.forEach(function (g) { g.items.forEach(function (i) { ALL[i] = g.name; }); });

module.exports = { GROUPS: GROUPS, headingOf: function (s) { return Object.prototype.hasOwnProperty.call(ALL, s) ? ALL[s] : ''; },
  isHeading: function (s) { return GROUPS.some(function (g) { return g.name === s; }); }, isReason: function (s) { return Object.prototype.hasOwnProperty.call(ALL, s); } };
