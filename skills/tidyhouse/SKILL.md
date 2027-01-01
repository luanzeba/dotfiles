---
name: tidyhouse
description: Look things up and save things in TidyHouse, Luan's household app, with the `house` command. Use for anything about his houses - appliances and systems (boiler, dishwasher), rooms, repairs and what was learned from them, plumbers and other contacts, manuals, warranties, invoices, insurance and other paperwork, house projects - and when he says "save this in TidyHouse" or "add it to the house app".
---

# TidyHouse

`house` reads and writes the same records Luan and his wife see in the iPhone app. `house --help` has every command.

```bash
house find boiler                  # every word must match; --kind thing, --house stratford
house show Boiler                  # fields, notes, photos, linked records, ids, rev (--json)
house file <photo-or-document-id> /tmp/manual.pdf   # then read it
house note Boiler "Water was below the lines. Added some; heat came back."
house attach Boiler photo.jpg caption="Water feed valve"
house attach Boiler invoice.pdf docType=invoice title="Boiler service" date=2026-12-31 amountCents=25000
house add contact name="Acme Plumbing" role=Plumber phone=555-0101 --house stratford
house edit Boiler vendor="Acme Plumbing"            # one field; the others stay
house undo                         # lists this machine's last ten changes
house undo <change id>             # takes one back; each save prints its id
```

## Saving

- Save what Luan asked for without asking again, then tell him what you saved and where.
- Look first (`house find`, `house show`): the record often exists, and its notes may already cover it.
- An event goes in with `house note`. To correct or reorganize notes, read them with `house show`, then
  `text=$(cat /tmp/notes.md) && house edit <record> notes="$text" --rev <rev it gave>`, keeping everything that's
  still true. (`notes="$(cat ...)"` would clear them if the file can't be read.)
- Write for someone standing in front of the thing: plain steps, in order. Say what's a guess.
- Look at photos before attaching them. Crop out people with `magick`. Location and other metadata are removed for you.
- Money is in cents, dates are `YYYY-MM-DD`.
- Other agents use this too: undo with the change id your own save printed.
- On failure it says whether anything was saved. If it can't tell, check with `house show` before trying again.

It can't delete (except by undo), link two existing records, or add a house: that's the app, or the admin CLI.
The code is `~/projects/tidyhouse/server/scripts/house.ts`. Never put real house data in that repo.
