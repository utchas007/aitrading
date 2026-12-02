# Verified trading signals

The scanner uses a directional technical setup and can incorporate AI interpretation when it has a recent issuer event for that ticker. A strength score of 75 means the setup scored 75 out of 100 under the scanner rules. For each recent review, the dashboard shows the score, any HOLD reason, the Interactive Brokers quote checks and links to official events.

## Sources and timestamps

- SEC EDGAR provides selected material 8-K filings, including earnings, acquisitions, material agreements and leadership changes. The Apple and AMD newsrooms provide fallback coverage.
- Federal Reserve monetary policy and BLS inflation and employment releases provide market context. An issuer catalyst requires a matching ticker and a publication time within 24 hours.
- The event archive records the official publication time and the first time this installation observed the event. If a feed is unavailable, its contribution depends on the recent events already in the archive.

## Deploy the schema and broker fields

From `deepseek-ui`, set `DATABASE_URL` for your intended database and use the project's schema setup commands. [Database setup](../DATABASE_SETUP.md)

```powershell
npx prisma db push
npx prisma generate
```

Deploy the updated `ib_service.py` with the scanner. Entry reviews use the broker's market data type, tick receipt time, last traded price, reported volume, bid and ask, and halt flag. Execution requires live broker data and a passing review.

The verified event migration adds the archive to an existing schema. The legacy migration chain expects `Notification` to exist before it adds that table's index. Use the project's database setup for fresh installations. [Verified event migration](../deepseek-ui/prisma/migrations/20261202000001_verified_market_events/migration.sql)

| Setting | Default | Effect |
| --- | --- | --- |
| `SEC_USER_AGENT` | Repository identifier | Set to your organization and contact address for SEC requests. |
| `REQUIRE_VERIFIED_CATALYST` | Off | Set to `1` to require a matching issuer event for every entry. |
| `MAX_ENTRY_QUOTE_AGE_MS` | `120000` | Maximum age of the broker tick at entry. |
| `MAX_ENTRY_SPREAD_BPS` | `50` | Maximum bid–ask spread in basis points. |

## Compare the issuer event requirement

In **Backtester**, select a ticker and date range, then click **Compare verified events**. Each side uses the same technical scoring and completed daily candles. One side also requires an issuer event published and seen by midnight UTC on the session date. The comparison needs at least 50 preceding daily bars to calculate indicators. Event coverage starts as the archive collects records.

Both sides simulate entering at the recorded open and exiting at the recorded close, with commission and adverse slippage per fill. The allocation controls the fraction of simulated equity available per entry. Results include trade count, net return, drawdown and estimated costs. This daily comparison measures the issuer event filter under those assumptions. Testing actual execution requires separate observations of order fills, spreads and borrow availability in an IB paper account.

To set cost assumptions explicitly, use this PowerShell request against the local app and choose dates with stored candles and events.

```powershell
$replay = @{
  mode          = 'verified-event-comparison'
  symbol        = 'AAPL'
  startDate     = '2026-12-01'
  endDate       = '2026-12-01'
  initialCash   = 100000
  allocation    = 0.10
  minConfidence = 75
  commissionBps = 5
  slippageBps   = 10
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri 'http://localhost:3001/api/trading/backtest' -ContentType 'application/json' -Body $replay
```
