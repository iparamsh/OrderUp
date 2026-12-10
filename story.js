/* ==========================================================================
   story.js — Order Up! scripted content
   Pure content: dialogue, choice text, answer keys, mini-game data and the
   pre/post test bank. Beat driver logic (what happens when a choice is
   picked) lives in game.js; this file only holds the words and the data
   tables that drive it, per the GDD's "content is fixed" rule.
   Beats 2 and 5 are not storyboarded yet — do not invent content for them.
   ========================================================================== */

const LETTERS = ['A', 'B', 'C', 'D'];

/* ---------------------------------------------------------------------- */
/* Pre/post test — DRAFT — team to review wording against WA/King County code */
/* The GDD's draft bank has 10 questions and doesn't mandate a count — kept  */
/* here in full so the team can still edit/restore any of them. The quiz    */
/* itself runs on TEST_QUESTIONS, a shorter 3-question pull spanning three  */
/* of the four beats (sick employee / temperature / hot water).            */
/* ---------------------------------------------------------------------- */

const TEST_QUESTIONS_BANK = [
  {
    q: "A coworker last vomited at 9 PM last night. It's 4:45 PM. Can they work tonight?",
    choices: [
      "Yes, if they wash their hands extra.",
      "Yes, if they wear gloves.",
      "Yes, if they're moved to hosting.",
      "No. They need 24 hours symptom-free, so not until after 9 PM."
    ],
    correct: 3,
    rule: "No work until vomiting and diarrhea have been gone for at least 24 hours. Report symptoms to the person in charge."
  },
  {
    q: "A worker is excluded for vomiting. Can they work as a host instead?",
    choices: [
      "Yes, hosting doesn't involve food.",
      "Yes, as long as they wash their hands first.",
      "No. An excluded worker can't be in the restaurant at all.",
      "Only if they wear gloves the whole shift."
    ],
    correct: 2,
    rule: "An excluded worker can't be in the restaurant at all, not even moved to hosting."
  },
  {
    q: "A coworker had food poisoning Tuesday and has been symptom-free since Wednesday morning. It's Friday.",
    choices: [
      "They can work.",
      "They need another full week off.",
      "They can only work if they wear gloves.",
      "They need a doctor's note before returning."
    ],
    correct: 0,
    rule: "They can work — well over 24 hours symptom-free."
  },
  {
    q: "A parent orders a medium-rare burger from the kids' menu. The adult menu has a consumer advisory.",
    choices: [
      "Serve it medium-rare — the advisory covers the whole menu.",
      "Cook it through. No undercooked food on a children's menu.",
      "Ask the parent to sign a waiver first.",
      "Serve it medium-rare, but only with gloves on."
    ],
    correct: 1,
    rule: "No raw or undercooked food on a children's menu. The menu's consumer advisory doesn't cover the kids' menu."
  },
  {
    q: "An adult orders a medium-rare burger from a menu with a written consumer advisory.",
    choices: [
      "Allowed.",
      "Not allowed under any circumstances.",
      "Allowed only if they sign off on it.",
      "Allowed only for regulars."
    ],
    correct: 0,
    rule: "Undercooked food is allowed for adults when the menu carries a written consumer advisory."
  },
  {
    q: "Minimum internal temperature for chicken, and where to measure it?",
    choices: [
      "135°F, at the surface.",
      "145°F, at the thinnest part.",
      "165°F, thickest part.",
      "165°F, thinnest edge."
    ],
    correct: 2,
    rule: "Poultry must reach 165°F, measured in the thickest part."
  },
  {
    q: "The handwash sink is in use and you need to plate bread.",
    choices: [
      "Use hand sanitizer.",
      "Wash at the 3-compartment sink.",
      "Put on gloves without washing first.",
      "Wait, wash at the handwash sink, then use tongs."
    ],
    correct: 3,
    rule: "Wash hands only at a handwash sink. Sanitizer and gloves don't replace handwashing."
  },
  {
    q: "A guest says they're allergic to sesame and asks if the burger is safe.",
    choices: [
      "Tell them it's probably fine.",
      "Ask the chef before answering.",
      "Write it on the ticket and move on.",
      "Suggest a different item without checking."
    ],
    correct: 1,
    rule: "Don't guess. Ask the chef, and tell the chef about the allergy."
  },
  {
    q: "A guest's lips swell and they start coughing after eating.",
    choices: [
      "Give them Benadryl and watch them.",
      "Call 911 now and get the manager.",
      "Ask if they have an EpiPen and wait.",
      "Get them water and let them step outside."
    ],
    correct: 1,
    rule: "Reaction: call 911 and get medical help immediately."
  },
  {
    q: "The handwash sink has no hot water mid-shift.",
    choices: [
      "Use hand sanitizer instead.",
      "Wash with cold water and scrub longer.",
      "Use the 3-compartment sink.",
      "Tell the manager right away. Without hot water, service has to stop."
    ],
    correct: 3,
    rule: "Operating without hot water is treated as an imminent health hazard."
  }
];

const TEST_QUESTIONS = [TEST_QUESTIONS_BANK[0], TEST_QUESTIONS_BANK[5], TEST_QUESTIONS_BANK[9]];

/* ---------------------------------------------------------------------- */
/* Beat 1 — Pre-shift: Sick Coworkers (4:45–4:52 PM)                      */
/* ---------------------------------------------------------------------- */

const BEAT1 = {
  p1: { time: 'FRI 4:45 PM', figures: [{ name: 'Owner' }, { name: 'YOU' }, { name: 'Jess' }, { name: 'Marco' }],
    speech: { speaker: 'OWNER', text: "We already have one bad inspection on record. An inspector could walk in any night this week." } },
  p2: { time: 'FRI 4:47 PM', figures: [{ name: 'Jess' }, { name: 'YOU' }],
    speech: { speaker: 'JESS (WHISPERING)', text: "I had a stomach bug. Last time I threw up was last night around 9. Please don't tell anyone, I need this shift." } },
  p3: { time: 'FRI 4:47 PM', prompt: "What do you tell Jess?", choices: [
    "If you're not throwing up anymore, you're fine. Just wash up extra.",
    "Tell the manager so she can put you on hosting or silverware.",
    "Wear gloves for your whole shift and you'll be okay.",
    "I'm telling the manager. You can't work until it's been 24 hours."
  ], correctIndex: 3 },
  p4_manager: { time: 'FRI 4:50 PM', figures: [{ name: 'Manager' }, { name: 'Jess' }],
    speech: { speaker: 'MANAGER', text: "Jess, go home. Come back once you've had no symptoms for 24 hours. Can you take two of her tables?" } },
  p5_nothing: { time: 'FRI 4:50 PM', dashed: [{ label: 'NOTHING HAPPENS', caption: "Jess works her section (or hosts, if you picked B). The shift continues normally." }] },
  mistakeAC: { severity: 'serious', what: "Sick employee worked", rule: "No work until vomiting and diarrhea have been gone for at least 24 hours. Report symptoms to the person in charge." },
  mistakeB: { severity: 'minor', what: "Sick employee moved to hosting", rule: "An excluded worker can't be in the restaurant at all, not even moved to hosting." },
  hiddenReveal: "Three of Jess's tables called in sick the next day. The inspector linked it to a sick employee.",
  p6: { time: 'FRI 4:52 PM', figures: [{ name: 'Marco' }],
    speech: { speaker: 'MARCO', text: "I had food poisoning Tuesday, but I've been fine since Wednesday morning." },
    dashed: [{ label: 'CALENDAR', caption: 'Today: Friday' }] },
  p7: { time: 'FRI 4:52 PM', prompt: "What do you do about Marco?", choices: [
    "Nothing. He's been symptom-free well over 24 hours, so he can work.",
    "Tell the manager. He was sick this week, so he should go home."
  ], correctIndex: 0 },
  p8_manager: { time: 'FRI 4:52 PM', figures: [{ name: 'Manager' }],
    speech: { speaker: 'MANAGER', text: "We're down a server. Everyone's section just got bigger." } },
  overcautiousMarco: { what: "Sent Marco home", rule: "He'd been symptom-free for well over 24 hours, so he could work." }
};

/* ---------------------------------------------------------------------- */
/* Beat 3 — The Burger Table (about 5:30–6:08 PM)                         */
/* ---------------------------------------------------------------------- */

const BEAT3 = {
  m1_p1: { time: 'FRI 5:30 PM', figures: [{ name: 'Parent' }, { name: 'Kid', small: true }],
    speech: { speaker: 'PARENT', text: "Kids' burger, medium-rare please. He likes it pink." },
    dashed: [{ label: 'MENU', caption: "Kids' Menu · Burger" }] },
  m1_p2: { time: 'FRI 5:30 PM', prompt: "What do you say?", choices: [
    "Kids' burgers have to be cooked through. I can do that for him.",
    "Sure! Our menu has the undercooked-food warning on it.",
    "I can do medium-rare if you're okay with the risk."
  ], correctIndex: 0 },
  m1_p3_correct: { time: 'FRI 5:30 PM', figures: [{ name: 'Parent' }], speech: { speaker: 'PARENT', text: "Fine, I guess." } },
  m1_mistake: { severity: 'serious', what: "Medium-rare burger served off the kids' menu", rule: "No raw or undercooked food on a children's menu. The menu's consumer advisory doesn't cover the kids' menu." },

  m2_p1: { time: 'FRI 5:34 PM', figures: [{ name: 'Guest' }],
    speech: { speaker: 'GUEST', text: "Same burger for me, medium-rare." },
    dashed: [{ label: 'MENU', caption: 'Classic Burger ... $14 *', note: '(tap * to read)', hidden: 'Undercooked meat may increase your risk of foodborne illness.' }] },
  m2_p2: { time: 'FRI 5:34 PM', prompt: null, choices: [
    "Sorry, we can only do well-done for safety.",
    "Sure, medium-rare coming right up.",
    "Sure, I'll just need you to sign off on it."
  ], correctIndex: 1 },
  m2_outcomeA: "The guest is annoyed. \"The menu says medium-rare is fine.\" The tip drops.",
  m2_outcomeC: "The guest looks confused. \"Sign off on what?\" The tip drops.",
  m2_overcautiousA: { what: "Refused a medium-rare burger to an adult", rule: "Undercooked food is allowed for adults when the menu carries a written consumer advisory." },
  m2_overcautiousC: { what: "Asked the guest to sign off", rule: "There's no sign-off rule. The written menu advisory is what allows it." },

  m3_p1: { time: 'FRI 5:50 PM', figures: [{ name: 'Chef' }], speech: { speaker: 'CHEF', text: "We're slammed. Temp that chicken sandwich for me." } },
  m3_p2: { time: 'FRI 5:51 PM', prompt: "The sandwich is waiting at the pass.", choices: [
    "Send it back to the kitchen.",
    "Run it to the table."
  ], correctIndex: 0 },
  m3_correct: { speaker: 'CHEF', text: "Good call." },
  m3_mistakeUnder: { severity: 'serious', what: "Chicken served under 165°F", rule: "Poultry must reach 165°F, measured in the thickest part." },
  m3_mistakeThin: { severity: 'minor', what: "Chicken temped at the thin edge", rule: "Poultry must reach 165°F, measured in the thickest part." },

  m4_p1: { time: 'FRI 6:05 PM', scene: 'sink', figures: [{ name: 'YOU' }, { name: 'Coworker' }],
    dashed: [
      { label: 'YOUR HANDS', caption: 'Just bussed a table of dirty plates' },
      { label: 'NEXT TASK', caption: 'Bread basket + lemon wedges' },
      { label: 'HANDWASH SINK', caption: 'In use' },
      { label: '3-COMP SINK', caption: 'Open' },
      { label: 'SANITIZER', caption: '' },
      { label: 'GLOVES', caption: '' }
    ] },
  m4_p2: { time: 'FRI 6:05 PM', prompt: "What do you do?", choices: [
    "Use hand sanitizer for now and grab the bread.",
    "Wash at the 3-compartment sink since it's open.",
    "Wait for the handwash sink, wash, then use tongs.",
    "Put on fresh gloves and grab the bread."
  ], correctIndex: 2 },
  m4_correct: "A short wait, so tickets slow a little. The bread goes out safe.",
  m4_mistakeA: { severity: 'minor', what: "Skipped the handwash sink while it was in use", rule: "Hand sanitizer can't replace handwashing, and there are no bare hands on ready-to-eat food." },
  m4_mistakeB: { severity: 'minor', what: "Skipped the handwash sink while it was in use", rule: "Wash hands only at a handwash sink. The 3-compartment sink is never for handwashing." },
  m4_mistakeD: { severity: 'minor', what: "Skipped the handwash sink while it was in use", rule: "Gloves still need a handwash first." }
};

/* ---------------------------------------------------------------------- */
/* Beat 4 — Table 12, The Birthday Allergy (about 6:30–7:10 PM)           */
/* ---------------------------------------------------------------------- */

const SESAME_GRID = [
  { label: "Classic Burger", sub: "Sesame-seed bun", sesame: true },
  { label: "Hummus Plate", sub: "With pita", sesame: true },
  { label: "Grain Bowl", sub: "Tahini dressing", sesame: true },
  { label: "Fries", sub: "Everything seasoning", sesame: true },
  { label: "Garden Salad", sub: "Poppy-seed dressing", sesame: false },
  { label: "Chia Pudding", sub: "Coconut milk", sesame: false },
  { label: "Grilled Chicken", sub: "Herb rub", sesame: false },
  { label: "Mac & Cheese", sub: "Baked", sesame: false }
];

const BEAT4 = {
  p1: { time: 'FRI 6:30 PM', figures: [{ name: 'Daniel' }, { name: 'Friend' }],
    dashed: [{ label: 'TABLE 12 · BIRTHDAY', caption: 'Party of 5' }],
    speech: { speaker: 'DANIEL', text: "I'm allergic to sesame. Is the burger safe?" } },
  p2: { time: 'FRI 6:30 PM', prompt: "What do you tell Daniel?", choices: [
    "Let me ask the chef and come right back.",
    "Our menu marks sesame items, and the burger isn't marked.",
    "I'll put NO SESAME on the ticket so the kitchen knows.",
    "Most of our allergy guests go with the grilled chicken."
  ], correctIndex: 0 },
  mistakeNoChef: { severity: 'serious', what: "Answered the allergy question without the chef", rule: "Don't guess. Ask the chef, and tell the chef about the allergy." },
  p3: { time: 'FRI 6:32 PM', figures: [{ name: 'Chef' }],
    speech: { speaker: 'CHEF', text: "The bun has sesame. A plain bun or a lettuce wrap works. What else is the table ordering?" } },
  sesameHeader: "Daniel's side of the table. Tap every item that contains sesame.",
  mistakeSesameMissed: (missed) => ({ severity: 'serious', what: `Missed sesame in: ${missed.join(', ')}`, rule: "Sesame is a major allergen (along with milk, eggs, fish, tree nuts, wheat, peanuts, soybeans and shellfish)." }),
  passCaught: { speaker: 'CHEF', text: "Good catch. Remaking it with clean tools." },
  mistakeCrossContact: { severity: 'serious', what: "Cross-contact at the pass", rule: "Gloves, utensils, equipment and surfaces can transfer allergens." },
  reaction_p1: { time: 'FRI 6:55 PM', dashed: [{ label: 'TABLE 12', caption: 'Daniel is coughing and his lips are swelling.' }] },
  reaction_p2: { time: 'FRI 6:55 PM', prompt: null, choices: [
    "Give him Benadryl from the first aid kit and watch him.",
    "Call 911 now and get the manager.",
    "Ask if he has an EpiPen and wait to see if it helps.",
    "Get him water and let him step outside for air."
  ], correctIndex: 1 },
  reaction_correct: "Paramedics arrive quickly. The manager files an incident report. Still a 1-star review: 'They told my friend it was safe.'",
  reaction_wrong: "Minutes are lost before anyone calls 911. The manager files an incident report, and a 1-star review follows.",
  mistakeReaction: { severity: 'critical', what: "Allergic reaction at Table 12", rule: "Tell the chef about every allergy, flag every allergen item, and prevent cross-contact. A guest's reaction is a critical failure." },
  mistakeDelayed911: { severity: 'serious', what: "Delayed calling 911 during an allergic reaction", rule: "Reaction: call 911 and get medical help immediately." }
};

/* ---------------------------------------------------------------------- */
/* Beat 6 — Climax: No Hot Water + The Inspector (7:45–8:10 PM)           */
/* ---------------------------------------------------------------------- */

const BEAT6 = {
  p1: { time: 'FRI 7:45 PM', figures: [{ name: 'YOU' }], dashed: [{ label: 'HANDWASH SINK', caption: "Water is cold and won't warm up." }] },
  p2: { time: 'FRI 7:45 PM', scene: 'sink', figures: [{ name: 'Coworker' }, { name: 'YOU' }],
    speech: { speaker: 'COWORKER', text: "Water heater's been weird all night. Just use sanitizer." } },
  p3: { time: 'FRI 7:46 PM', prompt: "What do you do?", choices: [
    "Use sanitizer for now and tell the manager after the rush.",
    "Wash with cold water and scrub longer to make up for it.",
    "Wash at the 3-compartment sink, since that water's hot.",
    "Go tell the manager right now, before anything else."
  ], correctIndex: 3 },
  p4_manager: { time: 'FRI 7:50 PM', figures: [{ name: 'Manager' }, { name: 'YOU' }],
    speech: { speaker: 'MANAGER', text: "We're pausing food service until the water's fixed." } },
  p5_inspectorGood: { time: 'FRI 8:00 PM', figures: [{ name: 'Inspector' }, { name: 'Manager' }],
    dashed: [{ label: 'SIGN ON DOOR', caption: 'Food service paused' }],
    speech: { speaker: 'INSPECTOR', text: "You stopped service and reported it. That's what I need to see." } },
  mistakeHotWater: { severity: 'serious', what: "Operated without hot water", rule: "In King County, operating without hot water is treated as an imminent health hazard. Wash hands only at a handwash sink with hot and cold running water. Hand sanitizer can't replace handwashing. The 3-compartment sink is never for handwashing." },
  pickLabel: { 0: 'You used hand sanitizer instead.', 1: 'You washed with cold water instead.', 2: 'You used the 3-compartment sink instead.' },
  p6_inspectorBad: { time: 'FRI 8:00 PM', figures: [{ name: 'Inspector' }],
    dashed: [{ label: 'HANDWASH SINK', caption: 'No hot water' }],
    speech: { speaker: 'INSPECTOR', text: "No hot water at the handwash sink. That's an imminent health hazard." } },
  p7_closed: { time: 'FRI 8:05 PM', figures: [{ name: 'Guest' }, { name: 'Guest' }, { name: 'Guest' }],
    dashed: [{ label: 'CLOSED', caption: 'By order of the health department' }, { label: 'GUESTS', caption: 'Sent home mid-meal' }] }
};
