---
name: render-screenshots
description: Render the dashboard screenshots in media/ (screenshot-overview, -tasks, -tables, -events) from generated fake data, check that they look real, and update the listings. Use after a change to examples/grafana-dashboard.json, the Compose stack or media/src/demo-data, or when asked to update or redo the listing screenshots.
---

# Render the dashboard screenshots

`scripts/render-dashboard.sh` starts the Compose stack as its own project, loads three days of fake data from `media/src/demo-data/generate.ts`, takes the screenshots in Grafana and removes the stack. It needs Docker, Node 22.18 or later, agent-browser and ImageMagick, and takes about two minutes.

1. Render into a scratch folder first, not `media/`:

   ```sh
   mkdir -p /tmp/screens && scripts/render-dashboard.sh /tmp/screens
   ```

   Without ImageMagick installed: `nix shell nixpkgs#imagemagick -c scripts/render-dashboard.sh /tmp/screens`.

2. Look at every image. Each must pass:
   - The "Now" row shows numbers in every tile, not "No data".
   - Every panel in the crop has data, and charts show a working day: busy office hours, a lunch dip, a quiet night.
   - Each crop starts at a row header and cuts no panel in half. When the dashboard layout moved, fix the crop offsets at the end of the script.
   - Nothing looks generated: no identical values across series, no timestamps all ending in the same second, no flat lines at a maximum.
   - No real names: the projects, branches and user stay the made-up ones in the generator.

   Fix what fails in the generator or the script and render again.

3. Show the images to the user and wait for approval before replacing anything in `media/`.

4. Copy them into `media/`. Each must stay 16:10, at least 1280x800 and at most 1.5 MB. If the set of screenshots changed, update `screenshots` in `orca-plugin.json`: alt text at most 160 characters, saying the data is illustrative.
