// Debate methods. Each method calls ask(providerId, system, prompt) and reports
// each step with onStep(step). Steps: {role, providerId, round, text, final?}.

const SYSTEM =
  'You are a careful expert taking part in a debate between different AI models. ' +
  'Accuracy matters more than agreement. Say when you are unsure. ' +
  'Do not agree just to be polite. Change your mind only when given a good reason.';

const ANSWER_RULES =
  'Be specific. State your key assumptions. ' +
  'End with one line: "Confidence: X/10".';

const letter = (i) => String.fromCharCode(65 + i); // 0 -> A

function transcript(steps, nameOf) {
  return steps
    .map((s) => {
      const who = nameOf(s.providerId);
      return `### ${s.role}${s.round ? ` (round ${s.round})` : ''}${who ? ` — ${who}` : ''}\n\n${s.text}`;
    })
    .join('\n\n');
}

// 1. Adversarial debate: one model answers, another attacks, the first revises. A judge decides.
async function adversarial({ question, proposer, critic, judge, rounds, ask, onStep }) {
  const steps = [];
  const anon = (id) => (id === proposer ? 'Proposer' : id === critic ? 'Critic' : 'Judge');
  const push = (s) => {
    steps.push(s);
    onStep(s);
  };

  let answer = await ask(proposer, SYSTEM, `Question:\n${question}\n\nGive your best answer. ${ANSWER_RULES}`);
  push({ role: 'Answer', providerId: proposer, round: 1, text: answer });

  for (let r = 1; r <= rounds; r++) {
    const critique = await ask(
      critic,
      SYSTEM,
      `You are the CRITIC. Another AI wrote the answer below. Find what is wrong or missing.\n` +
        `Do not invent problems. If the answer is solid, say so and say why.\n\n` +
        `Question:\n${question}\n\nAnswer to attack:\n${answer}\n\n` +
        `List, most important first:\n1. Factual errors\n2. Weak reasoning or hidden assumptions\n` +
        `3. Missing options, risks, or evidence\n4. A better answer, if one exists\n\n` +
        `End with one line: "Confidence the answer is right: X/10".`
    );
    push({ role: 'Critique', providerId: critic, round: r, text: critique });

    answer = await ask(
      proposer,
      SYSTEM,
      `Question:\n${question}\n\nYour last answer:\n${answer}\n\nA critic (a different AI) said:\n${critique}\n\n` +
        `Revise your answer. Accept points that are right. Push back on points that are wrong, with reasons. ` +
        `Do not give in just to agree.\nWrite the full revised answer, then a short "What changed" list. ${ANSWER_RULES}`
    );
    push({ role: 'Revised answer', providerId: proposer, round: r + 1, text: answer });
  }

  const final = await ask(
    judge,
    SYSTEM,
    `You are an impartial JUDGE. Below is a debate between AIs about a question.\n` +
      `Write the final answer for the user. Keep only claims that survived the critique.\n\n` +
      `Question:\n${question}\n\nDebate:\n${transcript(steps, anon)}\n\n` +
      `Format:\n## Final answer\n## Why (key reasons)\n## Still disputed\n## What would change this answer\n` +
      `Confidence: X/10`
  );
  push({ role: 'Verdict', providerId: judge, round: 0, text: final, final: true });
  return steps;
}

// 2. Town hall: every model answers on its own, then all see each other's (anonymous)
// answers, critique them, and revise. A moderator writes the final answer.
async function townhall({ question, panel, moderator, rounds, ask, onStep }) {
  const steps = [];
  const label = (id) => `Panelist ${letter(panel.indexOf(id))}`;
  const push = (s) => {
    steps.push(s);
    onStep(s);
  };

  // Round 1: answer alone, in parallel, so no one anchors on another model.
  let answers = await Promise.all(
    panel.map((id) =>
      ask(id, SYSTEM, `Question:\n${question}\n\nGive your best answer. ${ANSWER_RULES}`).then((text) => {
        push({ role: `${label(id)} — answer`, providerId: id, round: 1, text });
        return text;
      })
    )
  );

  for (let r = 2; r <= rounds + 1; r++) {
    const prev = answers;
    answers = await Promise.all(
      panel.map((id, i) => {
        const others = panel
          .map((oid, j) => (j === i ? null : `#### Panelist ${letter(j)}\n${prev[j]}`))
          .filter(Boolean)
          .join('\n\n');
        return ask(
          id,
          SYSTEM,
          `You are Panelist ${letter(i)} in a town hall of different AIs.\n\nQuestion:\n${question}\n\n` +
            `Your last answer:\n${prev[i]}\n\nThe other panelists said:\n${others}\n\n` +
            `1. Critique the other answers: what is wrong, weak, or missing? Name the panelist.\n` +
            `2. Note anything they got right that you missed.\n` +
            `3. Give your full revised answer. A majority view alone is not a reason to change. ${ANSWER_RULES}`
        ).then((text) => {
          push({ role: `${label(id)} — critique & revision`, providerId: id, round: r, text });
          return text;
        });
      })
    );
  }

  const latest = panel.map((id, i) => `### Panelist ${letter(i)} (final position)\n${answers[i]}`).join('\n\n');
  const final = await ask(
    moderator,
    SYSTEM,
    `You are the MODERATOR of a town hall where different AIs debated a question.\n` +
      `Write the final answer for the user. Weigh arguments by evidence, not by vote count.\n\n` +
      `Question:\n${question}\n\nFull debate:\n${transcript(steps, () => '')}\n\nFinal positions:\n${latest}\n\n` +
      `Format:\n## Final answer\n## Where the panel agreed\n## Where the panel disagreed (and who was more convincing)\n` +
      `## What would change this answer\nConfidence: X/10`
  );
  push({ role: 'Moderator summary', providerId: moderator, round: 0, text: final, final: true });
  return steps;
}

window.Debate = { adversarial, townhall };
