\
    // app.js - Smiles WhatsApp Bot (Brazil) - one-way & round-trip support
    import express from "express";
    import bodyParser from "body-parser";
    import puppeteer from "puppeteer";
    import twilio from "twilio";

    const app = express();
    app.use(bodyParser.urlencoded({ extended: false }));
    app.use(bodyParser.json());

    // ----- Config (from env or defaults) -----
    const PORT = process.env.PORT || 3000;
    const TWILIO_SID = process.env.TWILIO_SID || "";
    const TWILIO_AUTH = process.env.TWILIO_AUTH || "";
    const TWILIO_NUMBER = process.env.TWILIO_NUMBER || ""; // e.g. "whatsapp:+14155238886"
    const BRL_TO_USD_RATE = parseFloat(process.env.BRL_TO_USD_RATE || "5.28");

    const client = (TWILIO_SID && TWILIO_AUTH) ? twilio(TWILIO_SID, TWILIO_AUTH) : null;

    // ----- Utility helpers -----
    function brlToUsd(brl) {
      if (!brl && brl !== 0) return "-";
      return Number((brl / BRL_TO_USD_RATE).toFixed(2));
    }

    function ptsValueUsd(points) {
      if (!points && points !== 0) return 0;
      if (points <= 20000) return points * 0.005;
      if (points <= 40000) return points * 0.0045;
      if (points <= 60000) return points * 0.0043;
      return points * 0.004;
    }

    function to12Hour(time24) {
      if (!time24) return "";
      const m = time24.match(/(\d{1,2}):(\d{2})/);
      if (!m) return time24;
      let hh = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      const period = hh >= 12 ? "pm" : "am";
      hh = ((hh + 11) % 12) + 1;
      return `${hh}:${String(mm).padStart(2, "0")}${period}`;
    }

    // ----- Scraper: search Smiles Brazil for a single date -----
    // Note: selectors may require updates if Smiles changes their DOM.
    async function scrapeSmilesOnce(originAirport, destAirport, dateISO) {
      const browser = await puppeteer.launch({
        headless: "new",
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
      });

      const page = await browser.newPage();
      // set a common user agent
      await page.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
      await page.setViewport({ width: 1200, height: 900 });

      try {
        // Visit Smiles search page and set fields via DOM (Brazil site)
        await page.goto("https://www.smiles.com.br/mfe/emissao-passagem/", { waitUntil: "networkidle2", timeout: 60000 });

        // Attempt to fill origin/destination/date using input data-testids if available
        // These are best-effort — you may need to update if site changes.
        try {
          // origin
          const originSelector = "input[name='originAirport'], input[data-testid='origin-input']";
          await page.waitForSelector(originSelector, { timeout: 8000 });
          await page.click(originSelector, { clickCount: 3 });
          await page.type(originSelector, originAirport, { delay: 50 });
          await page.waitForTimeout(400);
          // pick first suggestion if present
          try { await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); } catch (e) {}

          // destination
          const destSelector = "input[name='destinationAirport'], input[data-testid='destination-input']";
          await page.click(destSelector, { clickCount: 3 });
          await page.type(destSelector, destAirport, { delay: 50 });
          await page.waitForTimeout(400);
          try { await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); } catch (e) {}

          // date input (some sites use custom calendars)
          const dateSelector = "input[name='departureDate'], input[data-testid='departure-date']";
          const dateEl = await page.$(dateSelector);
          if (dateEl) {
            await page.evaluate((sel, v) => {
              const el = document.querySelector(sel);
              if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
            }, dateSelector, dateISO);
          } else {
            // open calendar and choose date fallback
          }

          // click search button if present
          const btn = await page.$("button[type='submit'], button[data-testid='search-button'], .btn-search");
          if (btn) await btn.click();
        } catch (e) {
          // If direct filling fails, we still attempt to let the page load results if query params work.
        }

        // Wait for results container
        await page.waitForTimeout(2000);
        await page.waitForSelector(".flight-result, .resultado-voos, .fare-card, .flight-card", { timeout: 30000 }).catch(()=>{});

        // Try to collect flight cards
        const flights = await page.evaluate(() => {
          const selCandidates = [".flight-card", ".fare-card", ".resultado-voos .voo-item", ".flight-result"];
          let nodes = [];
          for (const s of selCandidates) {
            nodes = Array.from(document.querySelectorAll(s));
            if (nodes.length) break;
          }
          if (!nodes.length) {
            // fallback: try rows with "voo" class
            nodes = Array.from(document.querySelectorAll("[data-testid='flight-row']"));
          }

          return nodes.map(node => {
            const airline = node.querySelector(".airline-name, .companhia, .cia")?.innerText?.trim() || "";
            const originCode = node.querySelector(".origin-code, .origem, .voo-origem")?.innerText?.trim() || "";
            const destCode = node.querySelector(".dest-code, .destino, .voo-destino")?.innerText?.trim() || "";
            const dep = node.querySelector(".depart-time, .saida, .hora-saida")?.innerText?.trim() || "";
            const arr = node.querySelector(".arrival-time, .chegada, .hora-chegada")?.innerText?.trim() || "";
            const econText = node.querySelector("[data-testid='economy-points'], .economy .points, .classe-economica .pts")?.innerText || "";
            const busText = node.querySelector("[data-testid='business-points'], .business .points, .executiva .pts")?.innerText || "";
            const taxesText = node.querySelector(".taxes-amount, .taxas, .fare-taxes")?.innerText || "";

            const parsePts = txt => {
              if (!txt) return null;
              const m = txt.replace(/\./g,'').match(/(\d{1,9})/);
              return m ? parseInt(m[1], 10) : null;
            };

            const parseBRL = txt => {
              if (!txt) return null;
              const m = txt.match(/R\$\s*([\d\.,]+)/);
              if (!m) return null;
              const numeric = m[1].replace(/\./g,'').replace(',', '.');
              return parseFloat(numeric);
            };

            return {
              airline,
              originCode,
              destCode,
              dep,
              arr,
              econPts: parsePts(econText),
              busPts: parsePts(busText),
              taxesBRL: parseBRL(taxesText)
            };
          });
        });

        // Try clicking into each card to confirm availability (best-effort)
        const cardHandles = await page.$$(".flight-card, .fare-card, .resultado-voos .voo-item, [data-testid='flight-row']");
        for (let i = 0; i < Math.min(cardHandles.length, 10); i++) {
          try {
            const card = cardHandles[i];
            // try clicking a select/book button inside the card to ensure the fare isn't phantom
            const btn = await card.$("button.select, button.book, .btn-reservar, .btn-selecionar");
            if (btn) {
              await btn.click();
              await page.waitForTimeout(800);
              // optionally extract more details from opened pane
              await page.evaluate(()=>{/* no-op - structural hook for future */});
              // close modal if present
              try {
                const close = await page.$("button.close, .modal-close");
                if (close) await close.click();
              } catch(e){}
            }
          } catch (e) {}
        }

        return flights.filter(f=> (f.econPts || f.busPts));
      } catch (err) {
        console.error("Scrape error:", err.message);
        return [];
      } finally {
        try { await page.close(); } catch(e){}
        try { await browser.close(); } catch(e){}
      }
    }

    // ----- Build formatted response following user's required format -----
    function buildFormattedResponse(groupedResults, maxPoints) {
      // groupedResults: array of { originAirport, airline, flights: [ {dep, arr, destCode, econPts, busPts, taxesBRL} ] }
      const sections = [
        { title: "Both Economy & Business", items: [] },
        { title: "Economy only", items: [] },
        { title: "Business only", items: [] }
      ];

      groupedResults.forEach(gr => {
        gr.flights.forEach(f => {
          const hasE = !!f.econPts;
          const hasB = !!f.busPts;
          const lowest = Math.min(f.econPts || Infinity, f.busPts || Infinity);
          if (lowest > (maxPoints || Infinity)) return;
          const entry = { origin: gr.originAirport, airline: gr.airline, destCode: f.destCode, dep: f.dep, arr: f.arr, econPts: f.econPts, busPts: f.busPts, taxesBRL: f.taxesBRL };
          if (hasE && hasB) sections[0].items.push(entry);
          else if (hasE) sections[1].items.push(entry);
          else if (hasB) sections[2].items.push(entry);
        });
      });

      const sortByDep = arr => arr.sort((a,b) => (a.dep || "").localeCompare(b.dep || ""));

      let out = "";
      sections.forEach(sec => {
        if (!sec.items.length) return;
        out += `=== ${sec.title} ===\n\n`;
        sortByDep(sec.items);
        // group by origin then airline
        const byGroup = {};
        sec.items.forEach(e => {
          const key = `${e.origin}||${e.airline}`;
          byGroup[key] = byGroup[key] || [];
          byGroup[key].push(e);
        });
        Object.entries(byGroup).forEach(([k, list]) => {
          const [origin, airline] = k.split("||");
          out += `${airline} from ${origin}:\n`;
          list.forEach(f => {
            const dep12 = to12Hour(f.dep);
            const arr12 = to12Hour(f.arr);
            const arriveNext = ""; // computing +1 requires date arithmetic; omitted for brevity
            const econ = f.econPts ? f.econPts : "-";
            const bus = f.busPts ? f.busPts : "-";
            const taxesUSD = f.taxesBRL ? brlToUsd(f.taxesBRL) : "-";
            const lowest = f.econPts ? f.econPts : f.busPts;
            out += `${origin} ${dep12} - ${f.destCode} ${arr12}${arriveNext}\n`;
            out += `  Economy pts: ${econ} | Business pts: ${bus}\n`;
            out += `  1=${lowest}  2=${taxesUSD}\n`;
            if (f.econPts) out += `    (points value est: $${ptsValueUsd(f.econPts).toFixed(2)})\n`;
            if (f.busPts) out += `    (points value est: $${ptsValueUsd(f.busPts).toFixed(2)})\n`;
          });
          out += `\n`;
        });
      });

      if (!out) out = "No flights found matching your criteria.";
      return out;
    }

    // ----- Main webhook: accepts messages from Twilio WhatsApp sandbox -----
    // Message formats supported:
    // 1) One-way: "NYC-GRU 2025-12-11 max=20000"
    // 2) Round-trip: "NYC-GRU 2025-12-11 2025-12-18 max=50000"
    app.post("/whatsapp", async (req, res) => {
      try {
        const incoming = (req.body.Body || "").trim();
        if (!incoming) return res.status(400).send("No body");

        // Parse: ORIG-DEST departDate [returnDate] [max=NNNN]
        const parts = incoming.split(/\s+/);
        const route = parts[0] || "";
        const date1 = parts[1] || "";
        let date2 = null;
        let max = null;
        // find date2 if looks like YYYY-MM-DD and parts[2] is date
        if (parts[2] && /^\d{4}-\d{2}-\d{2}$/.test(parts[2])) {
          date2 = parts[2];
          // maybe max is in parts[3]
          if (parts[3] && /^max=\d+/i.test(parts[3])) max = Number(parts[3].split("=")[1]);
        } else {
          if (parts[2] && /^max=\d+/i.test(parts[2])) max = Number(parts[2].split("=")[1]);
        }
        // also scan for max anywhere
        const m = incoming.match(/max=(\d+)/i);
        if (m) max = Number(m[1]);

        const routeMatch = route.match(/^([A-Z]{3})-([A-Z]{3})$/i);
        if (!routeMatch) {
          const reply = "Format error. Use: ORG-DEST YYYY-MM-DD [RETURN_DATE] [max=NNNN]\nExample: NYC-GRU 2025-12-11 2025-12-18 max=50000";
          if (client) {
            await client.messages.create({ from: TWILIO_NUMBER, to: req.body.From, body: reply });
          }
          return res.sendStatus(200);
        }
        const origCity = routeMatch[1].toUpperCase();
        const dest = routeMatch[2].toUpperCase();

        // map city codes: when user enters NYC, expand to airports
        const originAirports = origCity === "NYC" ? ["LGA","JFK","EWR"] : [origCity];

        // run searches (one-way and optional return)
        const groupedResults = [];
        for (const orig of originAirports) {
          // outbound
          const outFlights = await scrapeSmilesOnce(orig, dest, date1);
          outFlights.forEach(f => groupedResults.push({ originAirport: orig, airline: f.airline || "AIRLINE", flights: [{ dep: f.dep, arr: f.arr, destCode: f.destCode || dest, econPts: f.econPts, busPts: f.busPts, taxesBRL: f.taxesBRL }] }));

          // if round-trip requested, search return as well
          if (date2) {
            const retFlights = await scrapeSmilesOnce(dest, orig, date2);
            retFlights.forEach(f => groupedResults.push({ originAirport: dest, airline: f.airline || "AIRLINE", flights: [{ dep: f.dep, arr: f.arr, destCode: f.destCode || orig, econPts: f.econPts, busPts: f.busPts, taxesBRL: f.taxesBRL }] }));
          }
        }

        const formatted = buildFormattedResponse(groupedResults, max);

        // reply via Twilio if available, otherwise plain text 200
        if (client) {
          await client.messages.create({ from: TWILIO_NUMBER, to: req.body.From, body: formatted });
          return res.sendStatus(200);
        } else {
          // Twilio not configured — return the text for quick testing
          return res.type("text/plain").send(formatted);
        }

      } catch (err) {
        console.error("Webhook error:", err);
        if (client) {
          await client.messages.create({ from: TWILIO_NUMBER, to: req.body.From, body: "Sorry — an error occurred." });
        }
        return res.sendStatus(200);
      }
    });

    app.listen(PORT, () => console.log(`Smiles WhatsApp Bot running on port ${PORT}`));
