# Azure running costs

Estimated 11 Dec 2026. These are approximate **US list prices**, before GST. The exact New Zealand North prices must be confirmed in Azure's pricing calculator before any figure goes to Paul. Conversion used: about NZ$1.66 to US$1.

## Reo Planner pilot: about US$23 a month (roughly NZ$40)

| Item | Size | US$ a month |
| --- | --- | --- |
| App hosting (App Service, Linux) | Basic B1 | 13 |
| Database (Azure SQL) | Basic, 2 GB | 5 |
| Test database (Azure SQL) | Basic, 2 GB | 5 |
| Microsoft login, spending alert, GitHub | | 0 |

## Full integrated system: about US$40 to US$70 a month (roughly NZ$65 to NZ$115)

| Item | US$ a month | Notes |
| --- | --- | --- |
| App hosting | 13 to 26 | May need the next size up (B2) with every department on it. The B2 price is an estimate |
| Database | 15 to 30 | Standard S0 (US$15) or S1 (US$30) as the data grows |
| Test database | 5 | |
| File storage (clock-in photos, site forms, documents) | 1 to 5 | About US$0.02 per GB a month |
| Long-term backups | a few dollars | Estimate |

A sensible ceiling to give Paul: under US$100 a month.

## Why it stays low
- You pay for the size of the machine and the amount of data, not per user or per department.
- New departments add screens and tables to the same app and database.

## Not included
- **AI agent:** costs nothing extra through the Claude accounts Paul and Glenn already have. A chat box inside the app for other staff would be pay-per-use. Not priced.
- **Savings:** BioTime and SiteDocs subscriptions end once those parts are rebuilt. Amounts unknown.

## Why not the free Azure SQL database
- The free version's monthly allowance is 100,000 seconds of compute (about 28 hours), and it pauses when that runs out. It's fine for testing, not for daily use.

## Sources
- App Service Linux pricing: https://azure.microsoft.com/en-us/pricing/details/app-service/linux/
- Azure SQL Database pricing: https://azure.microsoft.com/pricing/details/sql-database/
- Azure SQL free offer FAQ: https://learn.microsoft.com/en-us/azure/azure-sql/database/free-offer-faq
- Blob Storage cost estimates: https://learn.microsoft.com/en-us/azure/storage/blobs/blob-storage-estimate-costs
