# Smiles WhatsApp Bot (Brazil) — ZIP Package

## What's included
- `app.js` — Node.js Express server using Puppeteer to scrape Smiles (Brazil) and respond via Twilio WhatsApp webhook.
- `package.json` — dependencies and start script.
- `Dockerfile` — makes Chromium available for Puppeteer (suitable for Railway / Docker hosts).
- This package supports **one-way** and **round-trip** queries.

## How to deploy (quick)
1. Create a Railway (or other host) project and upload these files (or push to GitHub and connect Railway).
2. Set environment variables in Railway (or your host):
   - `TWILIO_SID` — your Twilio Account SID
   - `TWILIO_AUTH` — your Twilio Auth Token
   - `TWILIO_NUMBER` — the Twilio WhatsApp number (e.g. whatsapp:+14155238886)
   - `PUPPETEER_EXECUTABLE_PATH` — leave as `/usr/bin/chromium` (Dockerfile sets it)
   - `BRL_TO_USD_RATE` — optional, default 5.28
3. In Twilio WhatsApp sandbox, set the incoming webhook to:
   `https://<your-deploy-url>/whatsapp`
4. Send a WhatsApp test message:
   - One-way example: `NYC-GRU 2025-12-11 max=20000`
   - Round-trip example: `NYC-GRU 2025-12-11 2025-12-18 max=50000`
   Format: `ORIG-DEST departDate [returnDate] [max=NNNN]`
5. If Smiles site changes, update selectors in `app.js` (look for comments).

## Notes & Caveats
- Scraping can break if Smiles changes their site. The code attempts to click the fare to confirm availability, but selector tuning may be required.
- Using Puppeteer may be blocked or require stealth tactics. If you encounter blocking, a developer can add puppeteer-extra/stealth or use headful mode during debugging.
- Taxes are converted BRL → USD using `BRL_TO_USD_RATE` (default 5.28). Points valuation uses tiered rates per your rules.

## Need help?
Reply here and tell me which step you're on — I will walk you through it.
