# Quote drafts

An inquiry from Facebook Marketplace, the website contact form, email, or a phone call can be dropped in as one JSON file. The app lists it as an unsent draft. Nothing in that folder is emailed. Chad opens it, checks the haul price and the zone rule, then saves or exports it himself. Email is a separate step, and it sends only after he clicks Send Email.

Put each inquiry here:

`Desktop/Business/Disposal Solutions/Quote Drafts`

One inquiry is one `.json` file. The file name can be anything that ends in `.json`, for example `2026-12-07-sample-customer.json`. Copy `docs/examples/quote-draft.example.json` and fill it in.

The folder sits beside `counters.json`, `wheel-presets.json`, and `haul-rates.json`. Do not put drafts in the Estimates or Invoices folders. Those folders are for documents Chad has already chosen to save.

## Fields

| Field | Required | What to put |
| --- | --- | --- |
| `customerName` | One of name, phone, or email | The person or company asking for a price. |
| `phone` | One of name, phone, or email | A phone number, if they left one. |
| `email` | One of name, phone, or email | An email address, if they left one. |
| `source` | No | Where it came from: `marketplace`, `website`, `email`, `phone`, or `other`. `facebook` is read as marketplace. `wix` is read as website. The source is shown on screen only. It is not printed on the estimate. |
| `pickup` | No | Where the load is picked up. A town is enough. |
| `dropoff` | No | Where it is going. A named place such as Timmins uses the zone rule. |
| `serviceType` | No | `excavator`, `20 ft container`, `40 ft container`, or `other`. |
| `loadDescription` | No | Container size, grade, or what is on the trailer. This can be printed in the notes after Chad saves. |
| `units` | No | How many machines or containers. The app shows the number. It does not multiply the price. |
| `dateNeeded` | No | The date they asked for. Printed in the notes only after Chad saves. |
| `distanceKm` | No | Kilometres for the haul, if already known. Leave it out if it is not known. |
| `notes` | No | Anything else the customer said. |
| `receivedAt` | No | When the inquiry arrived, as a date and time. Shown on screen only. |

`distanceKm` is the haul distance, the number used for the per-km price. If pickup is Cochrane, the app also uses that number as the kilometres from Cochrane so the zone rule can run. Chad can change either number before he saves.

## What the app will not do

- It will not email the customer when a file appears.
- It will not turn a draft into a saved estimate until Chad opens it and clicks save.
- It will not print the private haul notes (the $2.20/km reference, the weight cap, or the Thunder Bay lane).
- It will not invent a zone surcharge. Until Chad types an amount in Settings, an out-of-town drop-off is priced at the base haul rate and the screen tells him the extra charge is still blank.

## Where Chad sees them

Open Estimates. The top card is Unsent quote drafts. Open one to land on Create Estimate with Heavy Haul filled in. Check the price, then use Save estimate. That stores his copy. It still does not email anyone.
