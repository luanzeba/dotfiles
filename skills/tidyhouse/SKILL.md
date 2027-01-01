---
name: tidyhouse
description: Look things up and save things in TidyHouse, Luan's household app, with the `house` command. Use for anything about his houses - appliances and systems (boiler, dishwasher), rooms, repairs and what was learned from them, plumbers and other contacts, manuals, warranties, invoices, insurance and other paperwork, house projects - and when he says "save this in TidyHouse" or "add it to the house app".
---

# TidyHouse

`house` reads and writes the same records Luan and his wife see in the iPhone app. `house --help` has every command.

```bash
house find boiler                  # every word must match; --kind thing, --house stratford
house show Boiler                  # fields, notes, photos, linked records, ids, rev (--json); its log at the end, newest first
house file <photo-or-document-id> /tmp/manual.pdf   # then read it
house log Boiler "Added water"     # today; or date=2026-12-31
house log Boiler "Annual service" date=2026-10-14 contact="Acme Plumbing" notes="New nozzle and filter."
house attach <entry id> invoice.pdf docType=invoice title="Invoice #1009" date=2026-10-14 amountCents=18900
house note Boiler "The valve sticks: open it with both hands."    # know-how, added to its notes
house attach Boiler photo.jpg caption="Water feed valve"
house attach Boiler manual.pdf docType=manual title="Boiler manual"
house add contact name="Acme Plumbing" role=Plumber phone=555-0101 --house stratford
house edit Boiler vendor="Acme Plumbing"            # one field; the others stay
house undo                         # lists this machine's last ten changes
house undo <change id>             # takes one back; each save prints its id
```

## Saving

- Save what Luan asked for without asking again, then tell him what you saved and where.
- Look first (`house find`, `house show`): the record often exists, and its notes may already cover it.
- Events go in the log: `house log <thing> "<what was done>"`, with details in notes=. Lasting know-how (how to, what's
  normal, what to watch) goes in the thing's notes.
- Look at the thing's log first (`house show <thing>`) and reuse its wording: "Added water" again, not "Topped up water".
  That also answers "when did we last ...?".
- Attach a visit's invoice to its log entry, by the id `house log` printed, not to the thing.
- Put the amount on the invoice (amountCents) when there is one, otherwise on the entry (costCents). Not on both.
- To correct or reorganize notes, read them with `house show`, then
  `text=$(cat /tmp/notes.md) && house edit <record> notes="$text" --rev <rev it gave>`, keeping everything that's
  still true. (`notes="$(cat ...)"` would clear them if the file can't be read.)
- Write for someone standing in front of the thing: plain steps, in order. Say what's a guess.
- Look at photos before attaching them. Crop out people with `magick`. Location and other metadata are removed for you.
- Money is in cents, dates are `YYYY-MM-DD`.
- Other agents use this too: undo with the change id your own save printed.
- On failure it says whether anything was saved. If it can't tell, check with `house show` before trying again.

It can't delete (except by undo), link two existing records, or add a house: that's the app, or the admin CLI.
The code is `~/projects/tidyhouse/server/scripts/house.ts`. Never put real house data in that repo.
