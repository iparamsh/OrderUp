# Prompt: Align the OrderUp prototype with the Order Up! GDD and storyboards

> Paste everything below this line into Claude Code, run from the root of the `OrderUp` repo (https://github.com/iparamsh/OrderUp.git).

---

You are working on **OrderUp**, a browser game prototype in this repo. It is three files: `index.html`, `style.css` and `game.js`. They use vanilla JS, a `<canvas>` and no build step. Read all three files completely before you change anything.

## Goal

Make the game consistent with our Game Design Document (GDD) and storyboards **without redesigning it**. The current game is a top-down, real-time restaurant floor. You walk a server around, take orders at tables, grab plates at the expo and bring checks. **Keep that core loop.** It is the "serving feel of Diner Dash" the GDD asks for. What has to change is everything layered on top of it:

- **Content:** replace the random, recurring food-safety pop-ups with the GDD's scripted story beats.
- **Feedback:** the safety score is hidden and consequences come later. Right now the game reveals right and wrong answers immediately.
- **HUD and economy:** a story clock, tips, and tickets waiting.
- **Ending:** an inspector climax decided by the hot-water choice, then an inspector's report and a pre/post test.
- **Controls:** tap/click must work so it runs on a phone.
- **Presentation:** title, font, HUD styling, dialogue panels.

### Guiding rules for this change

1. **Weave, don't rewrite.** Reuse the existing systems wherever a beat can hook into them:
   - the table state machine (`empty → seated → waiting → eating → check`)
   - `ticketQueue`, `pauseWorld()`/`resumeWorld()`, the overlay modal, `openOrderFlow()`, `onExpoInteract()`, `onSinkInteract()`, `deliverToTable()`, `settleCheck()`, `updateWorld()`
   - the canvas drawing functions, `showToast()`, `logEvent()`

   Keep movement, stamina/sprint, the tables, the expo, neglect and walkouts, and the visual style of the floor.
2. Stay in vanilla JS with no frameworks or build step. You may split the story content into a new `story.js` data file (loaded before `game.js`) if that keeps `game.js` readable.
3. **Content is fixed.** Use the dialogue, choice text, answer keys and rules below **verbatim**. Keep choices in the listed A/B/C/D order; don't shuffle them, because playtest data is compared by letter. Don't invent new beats or new food-safety scenarios.
4. **No hints anywhere.** Answer buttons are never colored green or red and never marked ✓ or ✗. Nothing on screen says whether a pick was right. The world simply reacts.
5. When you're done, give me a summary of what changed, a list of anything you couldn't implement exactly, and a walkthrough of how to test both endings. **Don't commit or push.** I'll review the diff first.

---

## 1. Naming and setting

- Game title: **Order Up!** with the tagline **"Serve fast, serve safe."** Tonight's shift is called **Friday Night Rush**: use that as the intro subtitle, but the `<title>`, intro heading and header comment should all say **Order Up!**
- Setting: a sit-down restaurant in **King County, Washington**, during one **Friday dinner rush (about 5–8 PM)**. The restaurant already has **one bad health inspection on record**, and an inspector could walk in any night this week. The restaurant name **Maple & Main** can stay.
- Rewrite the intro card to match: you're a server at Maple & Main in King County, it's Friday, the shift runs roughly 5–8 PM, and there's one bad inspection on file. Update the "How a Table Works" tutorial for the new controls (section 6). Remove the line saying check-ins "can come back more than once a shift": beats now fire once.

## 2. HUD: replace it with the GDD's three items

The GDD HUD is **always on** and shows exactly three things: **clock, tips earned, tickets waiting**. Restyle it as a **gray bar across the top**.

Remove from the HUD: Satisfaction meter, Tables Served, Errors and **Safety Violations**. The safety score must never be visible during play. You can keep these as internal state, and Tables Served / average ticket time can appear on the end report.

### 2a. Story clock (replaces the 2:00 countdown)

- Display format: `FRI 4:45 PM`.
- The shift runs on story time from **FRI 4:45 PM** (pre-shift lineup) to **FRI 8:10 PM** (report). Replace `SHIFT_DURATION`'s countdown with a story clock that advances while the floor is live. Add a constant `STORY_MINUTES_PER_REAL_SECOND`, starting at about `0.4` (5:00 → 7:45 PM is about 7 minutes of floor play). Tune it so a full playthrough, including dialogue, mini-games and both tests, takes about **15–20 minutes**, which is the GDD's session length.
- The clock pauses whenever the world is paused (dialogue, choices, mini-games), using the existing `pauseWorld()`/`resumeWorld()`.
- Within a beat, each panel shows the storyboard timestamp listed below. If a panel's listed time is later than the current clock, jump the clock forward to it. Never move the clock backward.
- The pre-shift lineup runs 4:45–4:52 PM. The floor opens at **5:00 PM**.

### 2b. Tips (replaces Satisfaction)

- Replace `state.satisfaction` with `state.tips` in dollars, starting at **$0**.
- `settleCheck()` adds a tip for that table: a base of about $12–18, reduced by how long the table waited past `GRACE` (reuse the existing neglect timing). Walkouts and food tossed on the pass earn $0 for that table and can drop a small amount. They should no longer touch a satisfaction meter.
- Story beats change tips where noted below ("tip drops", "full tip", "tips frozen").
- Rough calibration from the storyboards: about $12 by 5:30, about $60 by 6:05, about $96 by 6:30, about **$158 by 7:45**, about $171 by 8:00 if service continues. Tune the base tip and spawn rate to land in that range for a competent player.
- Once tips are **frozen** (climax, correct path), no more tips accrue, and the HUD shows `Tips $158 (frozen)` with whatever the real number is.

### 2c. Tickets waiting

- `Tickets waiting` = the number of parties seated and waiting to order, plus orders placed but not yet delivered (cooking, or sitting on the pass).
- It must **climb from 0 at the lineup to about 7 at the climax**. Storyboard targets: 0 at 4:45, 2 at 5:30, 3–4 by 5:50, 4–5 around 6:05–6:45, 6 by 7:10–7:45, 7 at 8:00 if service wasn't paused, and **0** once service is paused.
- To reach that with real tables, expand the floor from 4 to **8 tables**. Shrink or rearrange them so they fit the 800×480 canvas around the sink and expo. **Tables 1–4** are open at the start. Two more (**Jess's section, "Table 5" and "Table 6"**) unlock from Beat 1 choices (see below). The remaining tables unlock over time. One table is labeled **"Table 12"** and is reserved for the birthday party in Beat 4.
- Make spawn intervals shrink as story time goes on, so pressure ramps toward the climax.

## 3. Hidden safety score, delayed consequences, metrics

- Replace the `SCENARIOS` / `pickScenario` / `canTriggerScenario` / `SCENARIO_COOLDOWN` random system with **scripted beats that each fire once per shift**, in the order below.
- Keep a hidden `state.safety` score and a `state.mistakes` array. Each entry is `{ beat, what, rule }` and is shown **only** on the end-of-shift report. Also keep `state.overcautious`, an array of `{ beat, what, rule }` for picks that cost time or tips without making anyone safer (Marco sent home, refusing the adult burger, the made-up "sign-off" rule). These appear on the report as a separate list.
- Remove the per-choice countdown (`SCENARIO_SECONDS`, the timer bar and the "(no decision made)" hesitation penalty). The world is already paused during choices, and the GDD wants players to "still have time to think." The **only** timed moments are the two that the storyboards time: the sesame mini-game (0:20) and the cook at the pass (about 5 seconds).
- After a choice, show the in-world **outcome panel** from the storyboard for that path. On wrong paths that say "nothing happens," show that the shift continues normally and give **no** feedback text. Remove the "✓ Correct call / ✗ Not the safe call" verdict box, the explanatory feedback text and the `.btn.correct` / `.btn.incorrect` coloring.
- **Metrics logging:** for every choice, push `{ runId, beat, panel, pick: 'A'|'B'|..., correct: bool, storyTime, realTimestamp }` to an in-memory log. Do the same for mini-game taps. At the end, save the run (choices, mini-game results, tips, mistakes, open/closed, pre-test and post-test scores) to `localStorage['orderup_runs']`. Add a **"Download results (JSON)"** link on the report screen. The GDD metrics are pre/post improvement, correct picks per choice, which wrong options are picked, safety mistakes per shift and tips per shift.

## 4. New UI pieces (reuse the existing overlay modal)

1. **Dialogue panel:** simple 2D character figures on the **left** (stick-figure or simple shapes are fine; reuse the canvas customer-drawing style or small inline SVGs), each with a name label. A **speech bubble** sits beside them with the speaker's name in small caps. **Tap or click anywhere to continue.** Signs and objects (handwash sink, menu, calendar, sign on door, plates) are drawn as **dashed-border boxes** with a bold label and a small caption. The world is paused while it's open. The HUD stays visible.
2. **Choice panel:** a question line plus 2–4 option buttons labeled A–D, all in the same neutral style.
3. **Outcome panel:** the outcome text for the chosen path, then tap to continue.
4. **Mini-game panels:** the thermometer, spot-the-sesame and the cook at the pass, described in the beats below.
5. During a beat, the HUD shows the beat's storyboard time, tips and tickets waiting.

## 5. The scripted beats

The storyboards number them **Beat 1, 3, 4 and 6**. Beats 2 and 5 aren't storyboarded yet: **don't invent content for them**. Structure the beat list so new beats can be dropped in later, and leave clearly commented placeholders for Beats 2 and 5.

**Triggering:** each beat has a **story-time window** and a **hook** into an existing interaction. Once the clock passes the beat's start time, the next matching interaction fires it. If that hasn't happened within about 10 story minutes, force it with a short lead-in line (for example, "You head to the sink after bussing a table.") so no playthrough can skip a beat. Beats never repeat.

---

### Beat 1: Pre-shift: Sick Coworkers (4:45–4:52 PM, before the floor opens)

This plays as a dialogue scene before the canvas floor starts, after the pre-test (section 7). Tips $0, tickets 0.

- **Panel 1, 4:45 PM.** Figures: Owner, YOU, Jess, Marco. **OWNER:** "We already have one bad inspection on record. An inspector could walk in any night this week."
- **Panel 2, 4:47 PM.** Figures: Jess, YOU. **JESS (WHISPERING):** "I had a stomach bug. Last time I threw up was last night around 9. Please don't tell anyone, I need this shift."
- **Panel 3, choice, 4:47 PM.** *"What do you tell Jess?"*
  - A: "If you're not throwing up anymore, you're fine. Just wash up extra."
  - B: "Tell the manager so she can put you on hosting or silverware."
  - C: "Wear gloves for your whole shift and you'll be okay."
  - D: "I'm telling the manager. You can't work until it's been 24 hours." ← **correct**
- **D → Panel 4, 4:50 PM.** Figures: Manager, Jess. **MANAGER:** "Jess, go home. Come back once you've had no symptoms for 24 hours. Can you take two of her tables?" **Effect:** unlock Jess's 2 tables (Table 5, Table 6) for the player right away. Doing the right thing makes the rush harder.
- **A, B or C → Panel 5, 4:50 PM.** Dashed box **NOTHING HAPPENS**: "Jess works her section (or hosts, if you picked B). The shift continues normally." No feedback.
  - Hidden: add a mistake. For A or C: what = "Sick employee worked", rule = "No work until vomiting and diarrhea have been gone for at least 24 hours. Report symptoms to the person in charge." For B: what = "Sick employee moved to hosting", rule = "An excluded worker can't be in the restaurant at all, not even moved to hosting."
  - Store a flag so the report shows this **hidden reveal**: "Three of Jess's tables called in sick the next day. The inspector linked it to a sick employee."
- **Panel 6, 4:52 PM.** Figures: Marco, YOU. **MARCO:** "I had food poisoning Tuesday, but I've been fine since Wednesday morning." Dashed box **CALENDAR**: "Today: Friday".
- **Panel 7, choice, 4:52 PM.** *"What do you do about Marco?"*
  - A: "Nothing. He's been symptom-free well over 24 hours, so he can work." ← **correct**
  - B: "Tell the manager. He was sick this week, so he should go home."
- **A:** Marco works. Normal staffing, normal ticket times.
- **B:** **MANAGER:** "We're down a server. Everyone's section just got bigger." **Effect:** unlock 2 extra tables (Jess's tables if not already unlocked, otherwise the next locked ones), and multiply `COOK_MIN`/`COOK_MAX` by about 1.3 for the rest of the shift. Add to `overcautious`: what = "Sent Marco home", rule = "He'd been symptom-free for well over 24 hours, so he could work."
- Then the floor opens at 5:00 PM.

---

### Beat 3: The Burger Table (about 5:30–6:08 PM, on the floor)

Add 🥪 **Chicken Sandwich** to `FOOD_OPTIONS`.

**Moment 1: kids' burger.** Hook: the first table seated at or after 5:25 PM becomes the **burger table**, a party of Parent + Kid. Draw one smaller figure. When the player takes its order (`openOrderFlow`), the beat fires instead of the order going in directly.

- **Panel 1, 5:30 PM** (storyboard: tips about $42, tickets 2). Figures: Parent, Kid, YOU. **PARENT:** "Kids' burger, medium-rare please. He likes it pink." Dashed box **MENU**: "Kids' Menu · Burger".
- **Panel 2, choice.** *"What do you say?"*
  - A: "Kids' burgers have to be cooked through. I can do that for him." ← **correct**
  - B: "Sure! Our menu has the undercooked-food warning on it."
  - C: "I can do medium-rare if you're okay with the risk."
- **A:** **PARENT:** "Fine, I guess." That table's tip drops (for example, it pays half at checkout).
- **B or C:** the order goes in as normal and nothing is shown. Mistake: what = "Medium-rare burger served off the kids' menu", rule = "No raw or undercooked food on a children's menu. The menu's consumer advisory doesn't cover the kids' menu."
- In both cases the order is a 🍔 burger and the table continues through the normal loop.

**Moment 2: adult burger.** Hook: the next order taken after Moment 1 (5:34 PM).

- **Panel 4, 5:34 PM.** Figure: Guest. **GUEST:** "Same burger for me, medium-rare." Dashed box **MENU**: "Classic Burger ... $14 *" with the note "(tap * to read)". Tapping the `*` shows: "Undercooked meat may increase your risk of foodborne illness."
  - A: "Sorry, we can only do well-done for safety."
  - B: "Sure, medium-rare coming right up." ← **correct** (the consumer advisory is on the menu, so it's allowed)
  - C: "Sure, I'll just need you to sign off on it."
- **B:** order goes in, **full tip**.
- **A:** "Too cautious. The guest is annoyed and the tip drops." Add to `overcautious`: what = "Refused a medium-rare burger to an adult", rule = "Undercooked food is allowed for adults when the menu carries a written consumer advisory."
- **C:** "No sign-off rule exists. The guest is confused and the tip drops." Add to `overcautious`: what = "Asked the guest to sign off", rule = "There's no sign-off rule. The written menu advisory is what allows it."

**Moment 3: thermometer mini-game.** Hook: the player's first expo interaction at or after 5:50 PM. This takes over the hook the old random handwash scenario used in `onExpoInteract()`. That plate becomes a 🥪 chicken sandwich.

- **Panel 6, 5:50 PM** (tips about $58, tickets 4). Figure: Chef. **CHEF:** "We're slammed. Temp that chicken sandwich for me." Show a long rounded **CHICKEN BREAST** shape with two tappable spots, **A at the thin edge** and **B at the thickest part**, plus a **PROBE** readout showing `— °F`. Nothing on screen says which spot is which.
- Tap A → the probe reads **168°F**. Tap B → the probe reads **158°F**. Show **only** the reading for the spot they tapped.
- **Panel 7, choice, 5:51 PM.** *"The sandwich is waiting at the pass."*
  - A: "Send it back to the kitchen."
  - B: "Run it to the table."
- **Correct = tapped B, then picked A (send back).** **CHEF:** "Good call." The plate goes back on the grill and that ticket slows down: add cook time before it returns to the pass.
- **Anything else** (per the storyboard answer key): the chicken goes out and nothing is shown. Mistake: what = "Chicken served under 165°F" (or "Chicken temped at the thin edge" if they tapped A), rule = "Poultry must reach 165°F, measured in the thickest part." Flag it so the report adds: "An illness complaint was linked to it." Both spots are deliberate traps: A gives a passing number, and 158°F is the burger temperature from earlier.

**Moment 4: handwash sink in use.** Hook: the first `settleCheck()` (bussing a table) at or after 6:05 PM. Fire it as soon as the player next interacts with the sink or the expo.

- **Panel 9, 6:05 PM** (tips about $61, tickets 4). Figures: YOU, Coworker. Dashed boxes: **YOUR HANDS**: "Just bussed a table of dirty plates". **NEXT TASK**: "Bread basket + lemon wedges". **HANDWASH SINK**: "In use". **3-COMP SINK**: "Open". **SANITIZER**. **GLOVES**.
- **Panel 10, choice.** *"What do you do?"*
  - A: "Use hand sanitizer for now and grab the bread."
  - B: "Wash at the 3-compartment sink since it's open."
  - C: "Wait for the handwash sink, wash, then use tongs." ← **correct**
  - D: "Put on fresh gloves and grab the bread."
- **C:** "A short wait, so tickets slow a little. The bread goes out safe." Apply a small time cost: advance the clock a couple of story minutes and let the floor's timers run.
- **A, B or D:** nothing is shown. Mistake with a pick-specific rule:
  - A: "Hand sanitizer can't replace handwashing, and there are no bare hands on ready-to-eat food."
  - B: "Wash hands only at a handwash sink. The 3-compartment sink is never for handwashing."
  - D: "Gloves still need a handwash first."

**Canvas additions** so these places exist on the floor: next to the existing Handwash Sink, add a **3-Comp Sink** (the GDD's dish sink) and a small **Sanitizer + Gloves** shelf. They're labeled objects. The 3-comp sink is solid for collision, and none of them need an E interaction.

---

### Beat 4: Table 12, The Birthday Allergy (about 6:30–7:10 PM)

This replaces the old random tree-nut and shellfish allergy scenarios in `openOrderFlow()`. Only this beat deals with allergies.

Hook: at about 6:25 PM, **Table 12** is seated with a birthday party. Its label reads "Table 12 · Birthday (party of 5)", and it draws extra figures if space allows. The beat fires when the player takes its order.

- **Panel 1, 6:30 PM** (tips about $96, tickets 3). Figures: Daniel, Friend, YOU. Dashed box **TABLE 12 · BIRTHDAY**: "Party of 5". **DANIEL:** "I'm allergic to sesame. Is the burger safe?"
- **Panel 2, choice.** *"What do you tell Daniel?"*
  - A: "Let me ask the chef and come right back." ← **correct**
  - B: "Our menu marks sesame items, and the burger isn't marked."
  - C: "I'll put NO SESAME on the ticket so the kitchen knows."
  - D: "Most of our allergy guests go with the grilled chicken."
- **B, C or D:** the chef is never told. The order goes in, and the food will come out with sesame. Set the flag `table12Compromised = true`. Mistake: what = "Answered the allergy question without the chef", rule = "Don't guess. Ask the chef, and tell the chef about the allergy." Skip ahead to the **reaction** (below), which fires when the player delivers Table 12's food in `deliverToTable()`.
- **A → Panel 3, 6:32 PM.** Figures: Chef, YOU. **CHEF:** "The bun has sesame. A plain bun or a lettuce wrap works. What else is the table ordering?"
- **Panel 4: Spot the Sesame mini-game, 6:33 PM.** Header: "Daniel's side of the table. Tap every item with sesame." A visible **0:20 countdown** (this one is timed on purpose). Show a 2×4 grid of checkbox items in this order:
  - Classic Burger · sesame bun — **sesame**
  - Hummus Plate — **sesame** (made with tahini)
  - Grain Bowl · tahini dressing — **sesame**
  - Fries · everything seasoning — **sesame**
  - Garden Salad · poppy-seed dressing — decoy
  - Chia Pudding — decoy
  - Grilled Chicken
  - Mac & Cheese

  Add a "Done" button, or end automatically at 0:00.
  - **All four found** → Panel 5. Each decoy flagged costs time: add about 1 story minute per decoy and let the floor run.
  - **Any sesame item missed** → set `table12Compromised = true`. Mistake: what = "Missed sesame in: <items>", rule = "Sesame is a major allergen (along with milk, eggs, fish, tree nuts, wheat, peanuts, soybeans and shellfish)." Then go to the reaction on delivery.
- **Panel 5: The Pass, unprompted, 6:41 PM** (tickets 4). This happens **on the live canvas, not in a modal**. When Table 12's plate is up and the player is at or near the expo, draw a **Cook** figure at the pass, with Daniel's plate labeled "Plain bun · SESAME ALLERGY flag" and a "Sesame buns" basket. Animate the cook flipping a sesame bun, then Daniel's plain bun **with the same spatula**. **No pop-up, no toast, no prompt text.** The player has **about 5 real seconds** to tap or click the cook, or press E while within interact range of the expo.
  - **Tapped in time → Panel 6, 6:45 PM** (tickets 5). Figures: Chef, YOU. **CHEF:** "Good catch. Remaking it with clean tools." Table 12's ticket goes back to cooking for extra time, so the other tickets back up.
  - **Missed** → `table12Compromised = true`. Mistake: what = "Cross-contact at the pass", rule = "Gloves, utensils, equipment and surfaces can transfer allergens."
- **Reaction (only if `table12Compromised`):** fires when the player delivers Table 12's food.
  - **Panel 7, 6:55 PM** (tickets 5). Dashed box **TABLE 12**: "Daniel is coughing and his lips are swelling."
    - A: "Give him Benadryl from the first aid kit and watch him."
    - B: "Call 911 now and get the manager." ← **correct**
    - C: "Ask if he has an EpiPen and wait to see if it helps."
    - D: "Get him water and let him step outside for air."
  - **Panel 8, 7:10 PM** (tickets 6).
    - **B:** "Paramedics arrive quickly. The manager files an incident report. Still a 1-star review: 'They told my friend it was safe.'"
    - **A, C or D:** "Minutes are lost before anyone calls 911. Incident report, a 1-star review, and the safety score drops sharply." Add a heavy hidden safety penalty and a mistake: what = "Delayed calling 911 during an allergic reaction", rule = "Reaction: call 911 and get medical help immediately."
  - This is the **one immediate, visible consequence** in the game, because real reactions are fast. Even the right call here doesn't undo the earlier mistake, which stays on the report. Table 12 earns no tip on this path.

---

### Beat 6: Climax: No Hot Water + The Inspector (7:45–8:10 PM)

This replaces the old random "water heater's dead / use the bar sink" handwash scenario. **Delete that variant.** Its "correct" answer (use the bar sink) contradicts the GDD: if the water heater is dead, no sink has hot water, and King County treats that as an imminent health hazard.

Hook: the first sink interaction or `settleCheck()` at or after 7:45 PM. Force it by about 7:50 PM at the latest.

- **Panel 1, 7:45 PM** (tips about $158, **tickets 6**). Figure: YOU. Dashed box **HANDWASH SINK**: "Water is cold and won't warm up."
- **Panel 2.** Figures: Coworker, YOU. **COWORKER:** "Water heater's been weird all night. Just use sanitizer."
- **Panel 3, choice, 7:46 PM.** *"What do you do?"*
  - A: "Use sanitizer for now and tell the manager after the rush."
  - B: "Wash with cold water and scrub longer to make up for it."
  - C: "Wash at the 3-compartment sink, since that water's hot."
  - D: "Go tell the manager right now, before anything else." ← **correct**

**Correct path (D):**
- **Panel 4, 7:50 PM.** Figures: Manager, YOU. **MANAGER:** "We're pausing food service until the water's fixed." **Effects:** tips are **frozen**, and the HUD shows `Tips $X (frozen)`. Set `restaurantOpen = true`. Stop spawning new parties. Current parties finish or are comped and leave. Tickets waiting drops to **0**. On the canvas, add a "Food service paused" sign at the door or window.
- **Panel 5, 8:00 PM** (tickets 0). Figures: Inspector, Manager. Dashed box **SIGN ON DOOR**: "Food service paused". **INSPECTOR:** "You stopped service and reported it. That's what I need to see."

**Wrong path (A, B or C):**
- Nothing is shown at first. The floor resumes, and tips keep accruing until 8:00 (target about $171). Tickets climb to **7**.
- Mistake: what = "Operated without hot water", rule = "In King County, operating without hot water is treated as an imminent health hazard. Wash hands only at a handwash sink with hot and cold running water. Hand sanitizer can't replace handwashing. The 3-compartment sink is never for handwashing." Add the pick-specific part (A = sanitizer, B = cold water, C = 3-comp sink).
- **Panel 6, 8:00 PM** (tips about $171, tickets 7). The inspector **arrives during service** and walks to the handwash sink. If it's cheap, show this briefly on the canvas: draw an Inspector figure that walks in and goes to the sink, then open the panel. Figure: Inspector. Dashed box **HANDWASH SINK**: "No hot water". **INSPECTOR:** "No hot water at the handwash sink. That's an imminent health hazard."
- **Panel 7, 8:05 PM** (tickets "—"). Dashed box **CLOSED**: "By order of the health department". Figures: Guest, Guest, Guest. Dashed box **GUESTS**: "Sent home mid-meal". Set `restaurantOpen = false`. The restaurant is closed on the spot.

Both paths then go to the report at **8:10 PM**.

---

## 6. Controls: tap or click must work (phone or laptop)

The GDD says the game is **tap or click only** and runs in a **phone or laptop browser** with no instructions. Keep WASD/arrows/Shift/E as optional desktop shortcuts, and add:

- **Tap/click to move:** tapping an empty floor spot walks the server toward it. Use straight-line movement that reuses `movePlayer()`'s per-axis collision so it slides around obstacles. No real pathfinding is needed. Stop on arrival or when blocked.
- **Tap an object to go there and interact:** tapping a table, the expo or the sink walks the player over. When they arrive within `INTERACT_MARGIN`, call the same handler E would call (`tryInteract()` on that target).
- The cook in Beat 4 Panel 5 and the mini-game spots are tapped directly.
- **All dialogue and outcome panels advance on tap or click.** All choices are tap or click.
- Convert pointer coordinates using `canvas.getBoundingClientRect()` and the canvas-to-CSS scale, so it works when the canvas is scaled down.
- Make the canvas responsive (`width: 100%`, height auto, aspect ratio kept). The HUD, modals and mini-games must be usable at about **375px wide**. Keep tap targets at least about 44px.
- Update the intro instructions and the `.controls-hint` text to lead with "Tap where you want to go · Tap a table, the expo or the sink to use it", then mention keyboard shortcuts for desktop. Keep sprint keyboard-only; there's no sprint on touch.

## 7. Pre-test and post-test

The GDD measures learning with a **pre/post test**. Add a short multiple-choice test, using the **same questions both times**:

- **Pre-test:** after the intro card and before Beat 1.
- **Post-test:** started from the **"Take the post-test"** button on the report.
- **Results screen** after the post-test: pre score vs. post score, plus the per-question correct answer and the rule (feedback is fine here, after the game). Then offer "Play the shift again".
- One question per screen, no timer, no feedback during the test.
- Put the questions in a `TEST_QUESTIONS` array so the team can edit them. Mark the block with a comment: `// DRAFT — team to review wording against WA/King County code`.

Use this draft:

1. A coworker last vomited at 9 PM last night. It's 4:45 PM. Can they work tonight? → **No. They need 24 hours symptom-free, so not until after 9 PM.** (Distractors: yes if they wash hands extra; yes if they wear gloves; yes if they're moved to hosting.)
2. A worker is excluded for vomiting. Can they work as a host instead? → **No. An excluded worker can't be in the restaurant at all.**
3. A coworker had food poisoning Tuesday and has been symptom-free since Wednesday morning. It's Friday. → **They can work.**
4. A parent orders a medium-rare burger from the kids' menu. The adult menu has a consumer advisory. → **Cook it through. No undercooked food on a children's menu.**
5. An adult orders a medium-rare burger from a menu with a written consumer advisory. → **Allowed.**
6. Minimum internal temperature for chicken, and where to measure it? → **165°F, thickest part.**
7. The handwash sink is in use and you need to plate bread. → **Wait, wash at the handwash sink, then use tongs.** (Distractors: sanitizer; 3-comp sink; gloves without washing.)
8. A guest says they're allergic to sesame and asks if the burger is safe. → **Ask the chef before answering.**
9. A guest's lips swell and they start coughing after eating. → **Call 911 now and get the manager.**
10. The handwash sink has no hot water mid-shift. → **Tell the manager right away. Without hot water, service has to stop.**

## 8. End of shift: Inspector's Report (replaces `endShift()`)

Replace the current summary (letter grade, satisfaction %, three inspector tiers by violation count) with the storyboard's report, at **FRI 8:10 PM**:

- **Header:** "Inspector's Report".
- **Restaurant status:** **OPEN** (they reported the hot water) or **CLOSED: by order of the health department** (they didn't). This is decided **only** by the Beat 6 choice, not by a violation count.
- **Tips:** the final total, with a note when closed: "A big tip total means nothing if the restaurant closed."
- **Mistakes:** list **every** entry in `state.mistakes` in shift order, formatted like the storyboard: `✗ Sick employee worked. Rule: 24 hours symptom-free.` This list shows **whether the restaurant is open or closed**. If there are no mistakes, say so plainly.
- **Hidden reveals**, if flagged: Jess's tables calling in sick; the illness complaint linked to the chicken.
- A separate, softer list: **"Calls that cost you without making anyone safer"** (`state.overcautious`).
- Secondary service stats are fine to keep, de-emphasized: tables served, average ticket time.
- **Remove the A–D letter grade.** It isn't in the GDD.
- Buttons: **"Take the post-test"** (primary), plus the "Download results (JSON)" link from section 3.
- These ✓/✗ marks are fine here, because the report is where the truth is supposed to come out.

## 9. Visual and style changes (keep the floor art)

- **Font:** replace Georgia/serif with a clean, highly readable **sans-serif** (system UI stack: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`) everywhere, including canvas text.
- **HUD:** a gray bar across the top with three evenly spaced items: clock left, tips center, tickets right. This matches the storyboards.
- **Colors:** keep the warm restaurant floor and neutral tones. **Never** use color to hint at answers on choice buttons: delete `.btn.correct` and `.btn.incorrect`.
- **Dialogue and choice panels:** characters on the left, speech bubbles beside them, and dashed boxes for objects and signs, as in section 4. Keep them simple and readable, close to the storyboards' clean lo-fi layout.

## 10. Things to remove or retire

- `SCENARIOS` (both temperature hot-holding variants, the tree-nut and shellfish allergy variants, both old handwash variants), `pickScenario`, `shuffledChoices` (for story choices), `SCENARIO_SECONDS`, `SCENARIO_COOLDOWN`, `lastScenarioAt`, `canTriggerScenario` and `markScenarioTriggered`.
- The "(no decision made)" hesitation penalty and the scenario timer bar.
- The Satisfaction meter and the HUD stats Tables Served, Errors and Safety Violations.
- The A–D grade and the three-tier `inspectorResult` text.
- Any copy saying check-ins repeat during a shift.

## 11. Acceptance checklist (verify each one, and tell me which you checked and how)

- [ ] Title and intro say **Order Up!** ("Serve fast, serve safe."), with Friday Night Rush as the shift name. The setting is King County, WA, Friday 5–8 PM, with one bad inspection on record.
- [ ] The flow is intro → pre-test → Beat 1 dialogue → floor opens at 5:00 PM → Beat 3 (4 moments) → Beat 4 → Beat 6 → report at 8:10 PM → post-test → pre/post results.
- [ ] The HUD shows only `FRI h:mm PM`, `Tips $N` and `Tickets waiting: N`, in a gray top bar. The safety score is never visible during play.
- [ ] Tickets waiting starts at 0 and reaches about 7 at the climax on the wrong path, and 0 once service is paused on the right path.
- [ ] No choice button is ever colored or marked right or wrong, and no explanatory feedback appears during the shift. Only in-world outcome panels appear.
- [ ] Every choice uses the exact storyboard text and A–D order, and every answer key matches section 5.
- [ ] The thermometer mini-game shows only the tapped reading (A 168°F, B 158°F), and only B followed by "send back" avoids the mistake.
- [ ] Spot-the-sesame has a 0:20 timer, four sesame items and two decoys. Missing an item leads to the reaction. Decoys cost time.
- [ ] The cook at the pass has no prompt or pop-up and a window of about 5 seconds. Tapping the cook, or E near the expo, catches it.
- [ ] The allergic reaction fires on delivering Table 12's food only when the chef wasn't told, an item was missed, or the cross-contact was missed.
- [ ] Beat 6 **D** gives paused service, frozen tips, the inspector's approval, and OPEN. **A/B/C** gives continued service, tips rising, the inspector at 8:00, and CLOSED.
- [ ] The report lists every mistake with its rule, the hidden reveals, the overcautious list, OPEN or CLOSED, and a "Take the post-test" button. There's no letter grade.
- [ ] The whole game is playable with **only taps** in Chrome DevTools at a 375×667 viewport, and also with keyboard on desktop.
- [ ] Choice and mini-game logs save to `localStorage['orderup_runs']`, and the JSON download works.
- [ ] Beats 2 and 5 have commented placeholders and no invented content.
- [ ] A full playthrough takes about 15–20 minutes. Report the actual time you measured, and the value you chose for `STORY_MINUTES_PER_REAL_SECOND`.
- [ ] There are no console errors. `node --check game.js` (and `story.js` if you created it) passes.
