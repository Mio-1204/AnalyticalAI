// ===============================
// CONFIG & CONSTANTS
// ===============================
const POP_SIZE = 100;        // Was 40. More brains = better solutions.
const SURVIVAL_RATE = 0.1;   // Was 0.3. Only the top 10% survive (Ruthless).
const MUTATION_RATE = 0.1;   // Was 0.2. Less chaos, more stability.
const MUTATION_STRENGTH = 0.3; // Was 0.25. Fine-tuning, not wild swinging.


const MOVES = ["rock", "paper", "scissors"];
const IMAGES = {
  rock: "rock.png",
  paper: "paper.png",
  scissors: "scissors.png"
};

const beats = {
  rock: "scissors",
  paper: "rock",
  scissors: "paper"
};

// ===============================
// DOM ELEMENTS
// ===============================
const playerSelectEl = document.getElementById("playerSelect");
const resetBtn = document.getElementById("resetBtn");

const playerScoreEl = document.getElementById("playerScore");
const aiScoreEl = document.getElementById("aiScore");
const tieScoreEl = document.getElementById("tieScore");
const generationLabelEl = document.getElementById("generationLabel");

const playerChoiceImgEl = document.getElementById("playerChoiceImg");
const aiChoiceImgEl = document.getElementById("aiChoiceImg");
const playerChoiceFallbackEl = document.getElementById("playerChoiceFallback");
const aiChoiceFallbackEl = document.getElementById("aiChoiceFallback");
const playerChoiceTextEl = document.getElementById("playerChoiceText");
const aiChoiceTextEl = document.getElementById("aiChoiceText");

const roundResultEl = document.getElementById("roundResult");
const historyListEl = document.getElementById("historyList");

const moveButtons = document.querySelectorAll(".move-btn");

// fighter boxes (for confetti)
const playerFighterEl = document.getElementById("playerFighter");
const aiFighterEl = document.getElementById("aiFighter");

// ===============================
// PLAYER PROFILES & LOCAL STORAGE
// ===============================
let profiles = loadProfiles();
let currentProfileKey = playerSelectEl.value;

function makeEmptyProfile() {
  return {
    history: [], // only player moves, in order
    rounds: [],  // { player, ai, result }
    population: [],
    generation: 0,
    score: { player: 0, ai: 0, tie: 0 }
  };
}

function loadProfiles() {
  try {
    const raw = localStorage.getItem("evo_rps_profiles");
    if (!raw) {
      return {
        p1: makeEmptyProfile(),
        p2: makeEmptyProfile(),
        p3: makeEmptyProfile()
      };
    }
    const parsed = JSON.parse(raw);
    // ensure all keys exist with required fields
    ["p1", "p2", "p3"].forEach((key) => {
      if (!parsed[key]) parsed[key] = makeEmptyProfile();
      if (!parsed[key].history) parsed[key].history = [];
      if (!parsed[key].rounds) parsed[key].rounds = [];
      if (!parsed[key].population) parsed[key].population = [];
      if (!parsed[key].score) parsed[key].score = { player: 0, ai: 0, tie: 0 };
      if (!parsed[key].generation) parsed[key].generation = 1;
    });
    return parsed;
  } catch (e) {
    console.warn("Failed to load profiles, resetting:", e);
    return {
      p1: makeEmptyProfile(),
      p2: makeEmptyProfile(),
      p3: makeEmptyProfile()
    };
  }
}

function saveProfiles() {
  localStorage.setItem("evo_rps_profiles", JSON.stringify(profiles));
}

function getCurrentProfile() {
  return profiles[currentProfileKey];
}

function resetCurrentProfile() {
  profiles[currentProfileKey] = makeEmptyProfile();
  saveProfiles();
  updateUI();
  roundResultEl.textContent = "Learning reset for this player profile.";
}

// ===============================
// EVOLUTIONARY AI CORE
// ===============================

/**
 * A genome describes how the AI chooses moves based on the player's last move:
 * - base: used when there is no previous move
 * - afterRock/afterPaper/afterScissors: distribution conditioned on last move
 */
function makeRandomGenome() {
  return {
    base: randomDist(),
    afterRock: randomDist(),
    afterPaper: randomDist(),
    afterScissors: randomDist(),
    fitness: 0
  };
}

function randomDist() {
  let a = Math.random();
  let b = Math.random();
  let c = Math.random();
  const sum = a + b + c;
  return {
    rock: a / sum,
    paper: b / sum,
    scissors: c / sum
  };
}

function cloneGenome(genome) {
  return {
    base: { ...genome.base },
    afterRock: { ...genome.afterRock },
    afterPaper: { ...genome.afterPaper },
    afterScissors: { ...genome.afterScissors },
    fitness: 0
  };
}

function mutateDist(dist) {
  for (const move of MOVES) {
    if (Math.random() < MUTATION_RATE) {
      dist[move] += (Math.random() * 2 - 1) * MUTATION_STRENGTH; // +/- strength
    }
  }
  // Renormalize & clamp
  let total = 0;
  for (const move of MOVES) {
    dist[move] = Math.max(0.01, dist[move]);
    total += dist[move];
  }
  for (const move of MOVES) {
    dist[move] /= total;
  }
}

function mutateGenome(genome) {
  mutateDist(genome.base);
  mutateDist(genome.afterRock);
  mutateDist(genome.afterPaper);
  mutateDist(genome.afterScissors);
}

/**
 * Deterministic choice used during evaluation (for stable fitness)
 */
function argmaxChoice(dist) {
  let bestMove = MOVES[0];
  let bestVal = dist[bestMove];
  for (const move of MOVES.slice(1)) {
    if (dist[move] > bestVal) {
      bestVal = dist[move];
      bestMove = move;
    }
  }
  return bestMove;
}

/**
 * Random choice based on distribution – used in actual play so AI isn't fully deterministic.
 */
function weightedRandomChoice(dist) {
  let r = Math.random();
  let cumulative = 0;
  for (const move of MOVES) {
    cumulative += dist[move];
    if (r <= cumulative) return move;
  }
  return MOVES[MOVES.length - 1]; // fallback
}

function getDistForLastMove(genome, lastMove) {
  if (!lastMove) return genome.base;
  if (lastMove === "rock") return genome.afterRock;
  if (lastMove === "paper") return genome.afterPaper;
  if (lastMove === "scissors") return genome.afterScissors;
  return genome.base;
}

/**
 * Evaluate fitness of a single genome on the full player history.
 * We simulate many rounds: genome chooses AI moves based only on previous player move.
 */
function evaluateGenomeOnHistory(genome, history) {
  if (history.length < 2) {
    genome.fitness = 0;
    return;
  }

  let fitness = 0;
  let lastMove = history[0];

  for (let i = 1; i < history.length; i++) {
    const playerMove = history[i];
    const dist = getDistForLastMove(genome, lastMove);
    const aiMove = argmaxChoice(dist); 
    const outcome = getOutcome(playerMove, aiMove);
    
    // THIS IS WHERE WE PUNISH TIES
    // This only affects the "Fitness Score" (learning), NOT the UI.
    if (outcome === "ai") fitness += 1;
    else if (outcome === "player") fitness -= 1;
    else fitness -= 0.5; // Punish ties so AI hates them
    
    lastMove = playerMove;
  }
  genome.fitness = fitness;
}

function initPopulationIfNeeded(profile) {
  if (profile.population.length > 0) return;
  profile.population = [];
  for (let i = 0; i < POP_SIZE; i++) {
    profile.population.push(makeRandomGenome());
  }
}

/**
 * Evaluate all genomes & evolve one generation.
 */
function evolvePopulation(profile) {
  initPopulationIfNeeded(profile);
  const pop = profile.population;
  const history = profile.history;

  // Evaluate fitness
  for (const genome of pop) {
    evaluateGenomeOnHistory(genome, history);
  }

  // Sort by fitness descending
  pop.sort((a, b) => b.fitness - a.fitness);

  // Select top survivors
  const survivorCount = Math.max(2, Math.floor(POP_SIZE * SURVIVAL_RATE));
  const survivors = pop.slice(0, survivorCount);

  // Rebuild population via cloning + mutation
  const newPop = [];
  // Keep the best one exactly (elitism)
  newPop.push(cloneGenome(survivors[0]));
  newPop[0].fitness = survivors[0].fitness;

  while (newPop.length < POP_SIZE) {
    const parent = survivors[Math.floor(Math.random() * survivors.length)];
    const child = cloneGenome(parent);
    mutateGenome(child);
    newPop.push(child);
  }

  profile.population = newPop;
  //profile.generation += 1;
  
// DEBUG: Visualizing the Brain for the Video
  const best = profile.population[0];
  console.clear();
  console.log("%c GENERATION " + profile.generation, "color: cyan; font-size: 16px; font-weight: bold;");
  
  // Helper to format the log cleanly
  const format = (dist) => {
      const r = dist.rock; 
      const p = dist.paper; 
      const s = dist.scissors;
      const max = Math.max(r, p, s);
      
      // We show the probability + a checkmark if it's the choice
      return {
          "AI will Rock": (r * 100).toFixed(1) + "%" + (r === max ? " ✅" : ""),
          "AI will Paper": (p * 100).toFixed(1) + "%" + (p === max ? " ✅" : ""),
          "AI will Scissors": (s * 100).toFixed(1) + "%" + (s === max ? " ✅" : "")
      };
  };

  console.table({
    "PREVIOUS move = ROCK": format(best.afterRock),
    "PREVIOUS move = PAPER": format(best.afterPaper),
    "PREVIOUS move = SCISSORS": format(best.afterScissors)
  });
}

const EVOLUTIONS_PER_TURN = 5; // AI thinks 5x faster

function getAiMove(profile) {
  const history = profile.history;

  if (history.length === 0) {
    return MOVES[Math.floor(Math.random() * MOVES.length)];
  }

  // DEEP THINK LOOP
  // We run the evolution 5 times to adapt fast.
  // We do NOT increment the generation counter here anymore.
  for (let i = 0; i < EVOLUTIONS_PER_TURN; i++) {
     evolvePopulation(profile);
  }

  const bestGenome = profile.population[0];
  const lastMove = history[history.length - 1];
  const dist = getDistForLastMove(bestGenome, lastMove);

  return argmaxChoice(dist);
}

// ===============================
// GAME LOGIC
// ===============================
function getOutcome(player, ai) {
  if (player === ai) return "tie";
  if (beats[player] === ai) return "player";
  return "ai";
}

const MAX_HISTORY = 10; // AI only remembers the last 10 moves

function onPlayerMove(move) {
  const profile = getCurrentProfile();

  // 1. Manually increment generation ONCE per turn (Visual Fix)
  profile.generation += 1;

  // 2. AI decides (Inside here it will loop 5 times, but won't touch the counter)
  const aiMove = getAiMove(profile);

  // 3. Compute outcome
  const outcome = getOutcome(move, aiMove);
  if (outcome === "player") profile.score.player += 1;
  else if (outcome === "ai") profile.score.ai += 1;
  else profile.score.tie += 1;

  // 4. Record round
  profile.rounds.push({ player: move, ai: aiMove, result: outcome });
  profile.history.push(move);

  // THE FIX: SLIDING WINDOW (Forget old patterns)
  if (profile.history.length > MAX_HISTORY) {
      profile.history.shift(); 
  }

  saveProfiles();
  updateBoardDisplay(move, aiMove, outcome);
  updateUI();
}

function updateBoardDisplay(playerMove, aiMove, outcome) {
  // Update images/text for player
  setChoiceDisplay(
    playerChoiceImgEl,
    playerChoiceFallbackEl,
    playerChoiceTextEl,
    playerMove,
    "You chose"
  );

  // Update images/text for AI
  setChoiceDisplay(
    aiChoiceImgEl,
    aiChoiceFallbackEl,
    aiChoiceTextEl,
    aiMove,
    "AI chose"
  );

  // Result text
  if (outcome === "player") {
    roundResultEl.textContent = "You win this round!";
  } else if (outcome === "ai") {
    roundResultEl.textContent = "The AI wins this round!";
  } else {
    roundResultEl.textContent = "It's a tie!";
  }

  // small confetti on winner side
  triggerConfetti(outcome);
}

function setChoiceDisplay(imgEl, fallbackEl, textEl, move, prefixText) {
  if (IMAGES[move]) {
    imgEl.src = IMAGES[move];
    imgEl.classList.remove("hidden");
    fallbackEl.classList.add("hidden");
  } else {
    imgEl.classList.add("hidden");
    fallbackEl.classList.remove("hidden");
    fallbackEl.textContent = move ? move.charAt(0).toUpperCase() : "?";
  }
  textEl.textContent = move ? `${prefixText} ${move.toUpperCase()}` : "";
}

// ===============================
// CONFETTI HELPERS
// ===============================
function clearConfetti() {
  const existing = document.querySelectorAll(".confetti-container");
  existing.forEach((c) => c.remove());
}

function triggerConfetti(winner) {
  clearConfetti();

  let host = null;
  if (winner === "player") host = playerFighterEl;
  else if (winner === "ai") host = aiFighterEl;

  if (!host) return;

  const container = document.createElement("div");
  container.className = "confetti-container";

  const pieceCount = 25;
  for (let i = 0; i < pieceCount; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    piece.style.left = Math.random() * 100 + "%";
    piece.style.animationDelay = (Math.random() * 0.4).toFixed(2) + "s";
    container.appendChild(piece);
  }

  host.appendChild(container);

  // clean up after animation
  setTimeout(() => {
    container.remove();
  }, 1200);
}

// ===============================
// UI UPDATE
// ===============================
function updateUI() {
  const profile = getCurrentProfile();

  playerScoreEl.textContent = profile.score.player;
  aiScoreEl.textContent = profile.score.ai;
  tieScoreEl.textContent = profile.score.tie;
  generationLabelEl.textContent = profile.generation;

  // Recent rounds (show last 12)
  historyListEl.innerHTML = "";
  const recent = profile.rounds.slice(-12).reverse();
  for (const round of recent) {
    const li = document.createElement("li");
    const prettyResult =
      round.result === "player"
        ? "Player win"
        : round.result === "ai"
        ? "AI win"
        : "Tie";
    li.textContent = `You: ${round.player.toUpperCase()} | AI: ${round.ai.toUpperCase()} → ${prettyResult}`;
    historyListEl.appendChild(li);
  }
}

// ===============================
// EVENT LISTENERS
// ===============================
moveButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const move = btn.getAttribute("data-move");
    onPlayerMove(move);
  });
});

playerSelectEl.addEventListener("change", () => {
  currentProfileKey = playerSelectEl.value;
  updateUI();
  roundResultEl.textContent =
    "Switched player profile. Let's see how this AI behaves for you.";
});

resetBtn.addEventListener("click", () => {
  resetCurrentProfile();
});

// Initial UI
updateUI();