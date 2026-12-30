# Plan for milestone 7: content and polish

## The brief

"More missions, a progression system, save and load, onboarding, settings,
accessibility options, credits, and deployment as a static site."

The rule that outranks the list: quality of feel before quantity of
features, and cut scope before cutting quality.

## What gets built

1. **Three more jobs**, each leaning on a different part of the driving:
   - *Match Day*: the visiting team's kit and the cup, KSRTC Bus Station to
     the Municipal Stadium before kick-off. Short and against the clock; the
     load is sturdy.
   - *Eggs Before Breakfast*: trays of eggs from a farm on Kakkarikkal Road to
     a bakery in town, at dawn. Bumps and landings break eggs; cornering
     matters little.
   - *The Last Bus*: a nurse who missed her bus, from the Town Bus Stand to
     her home up the Pulpally road, at night in the rain. Her comfort is the
     load; the wet road is the difficulty.
   All three are one data-driven `Delivery` class. The Payasam Run stays as
   it is. No job targets a place of worship. Every person and shop is
   invented; roads and public landmarks keep their real names.
2. **Progression.** Stars earned on each job add up to a reputation with
   four ranks; jobs unlock at 1, 3 and 5 stars. Fares and tips add up in
   rupees. Finding the seven landmarks is counted.
3. **Save and load.** One save in the browser's local storage, written after
   every job, discovery and settings change. Returning players get
   "Continue" and a job board. Progress can be reset from settings.
4. **Onboarding.** Five short prompts on a first run, each cleared by doing
   the thing: pull away, steer, brake, follow the line, reset and pause.
5. **Settings.** Sound, music, time and weather (already there) plus
   graphics quality, and a settings screen reachable from the start screen.
6. **Accessibility.** Reduced motion (no camera shake or speed zoom),
   larger text, high-contrast HUD, relaxed timers (half as long again),
   slower dialogue. Reduced motion follows the system preference at first.
7. **Credits** brought up to date.
8. **Static site.** The build already uses relative paths. Add a page
   description, icon and web manifest, document hosting, and redeploy the
   Vercel preview.

## Cut, on purpose

- Remappable keys, cloud saves, multiple save slots.
- Buying or upgrading jeeps: rupees are a score for now.
- Voice acting, cut scenes.
- A workflow that publishes to GitHub Pages: it needs repository settings
  only the owner can change. The README says how.

## Risks

- **Three jobs untuned by hand.** A scripted driver plays each one in the
  tests (careful, and rough) so each is winnable and losable; a person still
  needs to play them.
- **Night rain is dark.** The Last Bus is the hardest to see in; relaxed
  timers and the guide line help.
- **main.ts grows.** Job board, settings and saving go in their own files.

## Verification

Unit tests for saving, unlocking and ranks; scripted-driver tests for each
new job; a headless browser pass through new game, job board, settings,
reload and continue; type check, full test suite, build size.

## Outcome

Built as planned.

- **Jobs.** Four on the board. A scripted driver wins each new one driving
  well and loses stars driving badly:
  - Match Day: brisk 216 s of 250, three stars; dawdling at 30 km/h, late.
  - Eggs Before Breakfast: steady 99 % in 417 s of 480; flat out, 61 %.
  - The Last Bus (wet road): gentle 98 % in 295 s of 360; rough, she walks.
- **Progress.** Twelve stars in all; jobs open at 1, 3 and 5; five ranks.
- **Save.** One record in local storage, read defensively. The game runs
  without storage and says so in settings.
- **Onboarding, settings, accessibility, credits**: as listed above.
- **Static site.** Served from a sub-folder in a test with no failed
  requests and no requests to any other host.

80 tests pass. The build is 6.2 MB.

Weak points:

- No person has played the three new jobs. The numbers come from a scripted
  driver; they need a human's feel, the eggs most of all.
- Rupees buy nothing yet.
- Jobs are taken from a board, not from people standing in the world.
- Keys cannot be remapped; there is one save, in one browser.
- The Last Bus at night in rain is dark on a dim screen.
- A job that sets its own hour puts the old hour back afterwards with a cut,
  hidden behind the result card or the board.

## Tuning pass on the new jobs

Each job was swept with the scripted driver at five paces and three styles
(smooth, keyboard-like, rough), then adjusted.

- **Match Day** was a pure race: thrashing it at 80 km/h scored three stars
  with the kit untouched. Clock 250 → 238 s, the kit slides sooner (rim 1.05
  → 0.9), and three stars need 82 % of it intact. Now: brisk and tidy 209 s,
  three stars; keyboard 216 s at 94 %, three stars; flat out and rough, 73 %,
  two stars; 35 km/h, late.
- **Eggs Before Breakfast** let a crawl at 35 km/h win. Clock 480 → 465 s,
  three stars from 78 %. Now: 45 to 65 km/h smooth is three stars; 35 is
  late; 75 and over breaks too many.
- **The Last Bus** dropped a keyboard driver from three stars at 50 km/h to
  nothing at 60. Softened (rim 0.6 → 0.66, rate 42 → 34). Now: 50 is three
  stars at 92 %, 60 is two stars, 70 and rough driving still lose her.
- **Bumps are now shown and heard.** A bump that costs something flashes the
  load meter and makes a thud. Before, eggs broke silently.

Still a scripted driver's verdict, not a person's.
