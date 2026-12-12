// ─────────────────────────────────────────────────────────────────────────────
// Seed course: Probability Foundations (Step 48). A second, non-code subject so
// the engine, agents and UI are checked against something other than DSA. Math
// is written in LaTeX between $…$ and rendered with KaTeX (lib/md.tsx). Same
// rules as dsa.ts: every distractor names the misconception behind it.
// ─────────────────────────────────────────────────────────────────────────────

import type { SeedConcept } from './dsa';

export const PROB_COURSE = {
  slug: 'probability-foundations',
  title: 'Probability Foundations',
  description:
    'The core of probability: sample spaces, counting, the addition and complement rules, conditional probability, independence, Bayes’ rule, expected value and the binomial distribution.',
  goal: 'Reason about chance and uncertainty with confidence',
};

export const PROB_CONCEPTS: SeedConcept[] = [
  {
    slug: 'sample-spaces',
    name: 'Sample spaces & equally likely outcomes',
    summary: 'Listing every possible outcome of an experiment, and computing a probability as favourable over total when the outcomes are equally likely.',
    prerequisites: [],
    objectives: ['List the sample space of a simple experiment', 'Compute probabilities by counting equally likely outcomes'],
    misconceptions: [
      { id: 'prob-unequal-outcomes', description: 'Treats outcomes as equally likely when they are not (for example the sums of two dice)' },
      { id: 'prob-order-ignored', description: 'Merges outcomes that differ only in order (treats HT and TH as one outcome)' },
      { id: 'prob-wrong-total', description: 'Miscounts the favourable outcomes or the size of the sample space' },
      { id: 'prob-not-a-probability', description: 'Misjudges which numbers can be probabilities (only values from 0 to 1, including 0 and 1, are allowed)' },
    ],
    lesson:
      'The **sample space** $S$ is the set of all possible outcomes. When every outcome is equally likely, $P(A) = \\frac{|A|}{|S|}$: favourable outcomes over all outcomes. Order matters when listing: tossing two coins gives $\\{HH, HT, TH, TT\\}$, four outcomes, not three. Every probability lies in $[0, 1]$: $0$ means impossible and $1$ means certain.',
    items: [
      {
        level: 1,
        stem: 'A fair six-sided die is rolled once. What is the probability of an even number?',
        options: [
          ['3', 'prob-not-a-probability', 'That is the number of even faces; a probability divides it by the 6 outcomes.'],
          ['1/2', null],
          ['1/6', 'prob-wrong-total', 'Three faces are even (2, 4 and 6), not one.'],
        ],
        explanation: 'Three of the six equally likely faces are even, so the probability is $\\frac{3}{6} = \\frac{1}{2}$.',
        hints: ['Which faces are even?', 'Divide the favourable count by the number of faces.'],
      },
      {
        level: 2,
        stem: 'Two fair coins are tossed. What is the probability of exactly one head?',
        options: [
          ['1/2', null],
          ['1/3', 'prob-order-ignored', 'HT and TH are different outcomes: there are 4 equally likely outcomes, and 2 of them have one head.'],
          ['1/4', 'prob-wrong-total', 'Two outcomes, HT and TH, have exactly one head.'],
        ],
        explanation: 'The sample space is $\\{HH, HT, TH, TT\\}$. Two outcomes have exactly one head, so the probability is $\\frac{2}{4} = \\frac{1}{2}$.',
        hints: ['Write out every outcome, keeping track of which coin is which.', 'How many of the outcomes have exactly one H?'],
      },
      {
        level: 3,
        stem: 'Two dice can sum to 2, 3, …, 12, which is 11 possible sums, so the probability that the sum is 7 is $\\frac{1}{11}$.',
        options: [
          ['True', 'prob-unequal-outcomes', 'The 11 sums are not equally likely: 7 can be made in 6 of the 36 ways, 2 in only one.'],
          ['False', null],
        ],
        explanation: 'The equally likely outcomes are the 36 ordered pairs, and 6 of them sum to 7, so $P(7) = \\frac{6}{36} = \\frac{1}{6}$.',
        hints: ['Are all eleven sums equally easy to make?', 'Count the ordered pairs that give a sum of 2, then those that give 7.'],
      },
      {
        level: 2,
        stem: 'Which of these numbers cannot be a probability?',
        options: [
          ['0', 'prob-not-a-probability', 'An impossible event has probability 0; that is allowed.'],
          ['1', 'prob-not-a-probability', 'A certain event has probability 1; that is allowed.'],
          ['0.999', 'prob-not-a-probability', 'Any number from 0 to 1 is a valid probability.'],
          ['1.2', null],
        ],
        explanation: 'Probabilities lie in $[0, 1]$, endpoints included. $1.2 > 1$, so it cannot be a probability.',
        hints: ['What range must every probability lie in?', 'Are the endpoints of that range allowed?'],
      },
      {
        level: 2,
        stem: 'Three fair coins are tossed. What is the probability of exactly two heads? Give a fraction or a decimal.',
        answer: '3/8',
        acceptable: ['0.375', '37.5%'],
        explanation: 'There are $2^3 = 8$ equally likely outcomes, and HHT, HTH and THH have exactly two heads: $\\frac{3}{8}$.',
        hints: ['How many outcomes are there for three coins?', 'List the outcomes with exactly two H, in every order.'],
      },
      {
        level: 2,
        stem: 'Two fair dice are rolled. In how many of the 36 equally likely outcomes is the sum 4?',
        answer: '3',
        acceptable: ['three'],
        explanation: 'The pairs are $(1, 3)$, $(2, 2)$ and $(3, 1)$: three outcomes. $(1, 3)$ and $(3, 1)$ are different outcomes.',
        hints: [
          'Write the (first die, second die) pairs that add up to four.',
          'Swapping the dice gives a different outcome unless both show the same number.',
        ],
      },
    ],
  },
  {
    slug: 'counting',
    name: 'Counting: permutations & combinations',
    summary: 'The multiplication principle, permutations when order matters and combinations when it does not.',
    prerequisites: ['sample-spaces'],
    objectives: ['Count with the multiplication principle', 'Choose between permutations and combinations', 'Count with and without replacement'],
    misconceptions: [
      { id: 'prob-count-add', description: 'Adds the number of choices for successive steps instead of multiplying them' },
      { id: 'prob-perm-vs-comb', description: 'Counts ordered arrangements when order does not matter, or unordered ones when it does' },
      { id: 'prob-replacement', description: 'Ignores whether an item can be chosen again (with or without replacement)' },
      { id: 'prob-factorial-misuse', description: 'Uses n! when only some of the n items are arranged, or when nothing is being ordered' },
    ],
    lesson:
      'If one choice can be made in $m$ ways and the next in $n$ ways, together they can be made in $m \\times n$ ways. Arranging $k$ of $n$ distinct items in order: $P(n, k) = \\frac{n!}{(n-k)!}$. Choosing $k$ of $n$ when order does not matter: $\\binom{n}{k} = \\frac{n!}{k!\\,(n-k)!}$, the ordered count divided by the $k!$ orders of each group. With replacement, each of $k$ positions has all $n$ choices: $n^k$.',
    items: [
      {
        level: 1,
        stem: 'You have 3 shirts and 4 pairs of trousers. How many different outfits of one shirt and one pair of trousers can you make?',
        options: [
          ['7', 'prob-count-add', 'Each shirt goes with every pair of trousers, so the counts multiply.'],
          ['12', null],
          ['144', 'prob-factorial-misuse', 'Nothing is being arranged in order here: 4! × 3! counts orderings, not outfits.'],
        ],
        explanation: 'Multiplication principle: $3 \\times 4 = 12$ outfits.',
        hints: ['For one shirt, how many outfits are there?', 'Repeat that for every shirt.'],
      },
      {
        level: 2,
        stem: 'Eight runners race. In how many ways can the gold, silver and bronze medals be awarded?',
        options: [
          ['336', null],
          ['56', 'prob-perm-vs-comb', 'The medals are different, so order matters: 8 × 7 × 6, not 8 choose 3.'],
          ['40320', 'prob-factorial-misuse', 'Only 3 of the 8 runners get a medal: 8 × 7 × 6, not 8!.'],
          ['512', 'prob-replacement', 'One runner can’t win two medals, so the choices shrink: 8 × 7 × 6, not 8³.'],
        ],
        explanation: '$P(8, 3) = 8 \\times 7 \\times 6 = 336$.',
        hints: ['How many runners can win gold? Then silver?', 'Order matters and nobody wins twice.'],
      },
      {
        level: 3,
        stem: 'How many different 2-person committees can be chosen from 5 people?',
        options: [
          ['10', null],
          ['20', 'prob-perm-vs-comb', 'Ana-then-Ben is the same committee as Ben-then-Ana, so divide the ordered count by 2.'],
          ['25', 'prob-replacement', 'One person can’t fill both seats.'],
          ['7', 'prob-count-add', 'Counting doesn’t add the sizes; use $5 \\times 4 / 2$ or list the pairs.'],
        ],
        explanation: '$\\binom{5}{2} = \\frac{5 \\times 4}{2} = 10$.',
        hints: ['Does the order of the two members matter?', 'Count ordered pairs, then correct for each pair being counted twice.'],
      },
      {
        level: 3,
        stem: 'A 4-digit PIN uses the digits 0–9, and digits may repeat. How many PINs are possible?',
        options: [
          ['10000', null],
          ['5040', 'prob-replacement', 'Digits may repeat, so every position has all 10 choices.'],
          ['210', 'prob-perm-vs-comb', 'Order matters in a PIN: 1234 and 4321 are different.'],
          ['40', 'prob-count-add', 'The positions multiply: 10 × 10 × 10 × 10.'],
        ],
        explanation: 'Each of the 4 positions has 10 choices: $10^4 = 10000$.',
        hints: ['How many choices does the first digit have? The second?', 'Repeats are allowed, so the choices don’t shrink.'],
      },
      {
        level: 2,
        stem: 'In how many different orders can the letters of the word MATH be arranged?',
        answer: '24',
        acceptable: ['twenty-four', 'twenty four'],
        explanation: 'Four distinct letters: $4! = 4 \\times 3 \\times 2 \\times 1 = 24$.',
        hints: ['How many choices are there for the first letter, then the second?', 'Multiply the choices for each position.'],
      },
      {
        level: 3,
        stem: 'A pizza place offers 6 toppings. How many ways are there to choose 3 different toppings?',
        answer: '20',
        acceptable: ['twenty'],
        explanation: '$\\binom{6}{3} = \\frac{6 \\times 5 \\times 4}{3!} = \\frac{120}{6} = 20$.',
        hints: ['Does the order you pick the toppings in matter?', 'Count ordered choices, then divide by the number of orders of three toppings.'],
      },
    ],
  },
  {
    slug: 'probability-rules',
    name: 'Addition & complement rules',
    summary: 'Combining events with "or" and "not": the addition rule, mutually exclusive events and the complement.',
    prerequisites: ['sample-spaces'],
    objectives: ['Use the addition rule for overlapping events', 'Use the complement rule', 'Tell mutually exclusive events from independent ones'],
    misconceptions: [
      { id: 'prob-add-overlap', description: 'Mishandles the overlap when combining events with "or" (adds without subtracting it, or uses only the overlap)' },
      { id: 'prob-complement', description: 'Gets the complement wrong (uses $P(A)$ for "not A", or doesn’t subtract from 1)' },
      { id: 'prob-exclusive-independent', description: 'Confuses mutually exclusive events with independent events' },
      { id: 'prob-sum-over-one', description: 'Accepts probabilities above 1, or exhaustive outcomes that don’t add to 1' },
    ],
    lesson:
      'For any events, $P(A \\cup B) = P(A) + P(B) - P(A \\cap B)$: the overlap is subtracted because adding counts it twice. If $A$ and $B$ are **mutually exclusive** (they can’t both happen), $P(A \\cap B) = 0$ and the probabilities simply add. The **complement** "not $A$" has $P(A^c) = 1 - P(A)$. The probabilities of outcomes that cover every possibility, without overlap, add to exactly 1.',
    items: [
      {
        level: 1,
        stem: 'The probability of rain tomorrow is 0.3. What is the probability of no rain?',
        options: [
          ['0.7', null],
          ['0.3', 'prob-complement', 'No rain is the complement of rain: 1 − 0.3.'],
          ['1.3', 'prob-sum-over-one', 'A probability can’t exceed 1; subtract from 1 instead of adding.'],
        ],
        explanation: '$P(\\text{no rain}) = 1 - 0.3 = 0.7$.',
        hints: ['Rain and no rain cover every possibility.', 'Their probabilities must add to one.'],
      },
      {
        level: 2,
        stem: '$P(A) = 0.5$, $P(B) = 0.4$ and $P(A \\cap B) = 0.2$. What is $P(A \\cup B)$?',
        options: [
          ['0.9', 'prob-add-overlap', 'Outcomes in both A and B are counted twice; subtract P(A and B).'],
          ['0.7', null],
          ['0.2', 'prob-add-overlap', 'That is the overlap alone; "A or B" includes everything in either event.'],
        ],
        explanation: '$P(A \\cup B) = 0.5 + 0.4 - 0.2 = 0.7$.',
        hints: ['Adding P(A) and P(B) counts the overlap how many times?', 'Use the addition rule.'],
      },
      {
        level: 3,
        stem: 'If $A$ and $B$ are mutually exclusive and both have positive probability, then they are independent.',
        options: [
          ['True', 'prob-exclusive-independent', 'Exclusive events can’t happen together, so learning that A happened makes B impossible: they are dependent.'],
          ['False', null],
        ],
        explanation: 'Independence needs $P(A \\cap B) = P(A)P(B) > 0$, but mutually exclusive events have $P(A \\cap B) = 0$. So they are dependent.',
        hints: ['If A happens, what is the chance that B happens too?', 'Compare P(A and B) with P(A) × P(B).'],
      },
      {
        level: 3,
        stem: 'A spinner lands on red with probability 0.5, blue with 0.3 and green with 0.4, and these are its only colours. What is wrong?',
        options: [
          ['Nothing is wrong', 'prob-sum-over-one', 'The three probabilities add to 1.2; outcomes that cover everything must add to exactly 1.'],
          ['The probabilities add to more than 1', null],
          ['Green should be 1 − 0.4 = 0.6', 'prob-complement', 'The complement of green isn’t needed here; check the total instead.'],
          [
            'Red and blue overlap, so the overlap must be subtracted',
            'prob-add-overlap',
            'One spin shows one colour: the colours are mutually exclusive, with no overlap.',
          ],
        ],
        explanation: '$0.5 + 0.3 + 0.4 = 1.2 > 1$. The colours are exclusive and cover every outcome, so they must add to exactly 1.',
        hints: ['Add the three probabilities.', 'What must they add up to?'],
      },
      {
        level: 2,
        stem: 'A fair die is rolled. What is the probability of not rolling a six? Give a fraction.',
        answer: '5/6',
        explanation: '$P(\\text{not } 6) = 1 - \\frac{1}{6} = \\frac{5}{6}$.',
        hints: ['Find the probability of rolling a six first.', 'Use the complement rule.'],
      },
      {
        level: 3,
        stem: '$P(A) = 0.6$, $P(B) = 0.5$ and $P(A \\cup B) = 0.8$. What is $P(A \\cap B)$?',
        answer: '0.3',
        acceptable: ['3/10'],
        explanation: 'From the addition rule, $P(A \\cap B) = P(A) + P(B) - P(A \\cup B) = 0.6 + 0.5 - 0.8 = 0.3$.',
        hints: ['Write down the addition rule.', 'Rearrange it to find the overlap.'],
      },
    ],
  },
  {
    slug: 'conditional',
    name: 'Conditional probability',
    summary: 'The probability of an event given that another has happened: restricting the sample space to the condition.',
    prerequisites: ['probability-rules'],
    objectives: ['Compute $P(A \\mid B)$ from counts or probabilities', 'Tell $P(A \\mid B)$ from $P(B \\mid A)$ and from $P(A \\cap B)$'],
    misconceptions: [
      { id: 'prob-cond-reversed', description: 'Confuses $P(A \\mid B)$ with $P(B \\mid A)$' },
      { id: 'prob-cond-wrong-base', description: 'Divides by the whole sample space (or multiplies) instead of dividing by the probability of the condition' },
      { id: 'prob-cond-joint', description: 'Confuses $P(A \\mid B)$ with $P(A \\cap B)$' },
    ],
    lesson:
      'Knowing that $B$ happened shrinks the sample space to $B$. So $P(A \\mid B) = \\frac{P(A \\cap B)}{P(B)}$: the share of $B$ that is also $A$. Rearranged, this is the **multiplication rule** $P(A \\cap B) = P(B)\\,P(A \\mid B)$. The order matters: $P(A \\mid B)$ and $P(B \\mid A)$ divide by different things and are usually different.',
    items: [
      {
        level: 2,
        stem: 'A bag has 3 red and 2 blue balls. Two are drawn without replacement. Given that the first is red, what is the probability that the second is red?',
        options: [
          ['1/2', null],
          ['3/5', 'prob-cond-wrong-base', 'After one red ball is removed, 4 balls are left and 2 of them are red.'],
          ['3/10', 'prob-cond-joint', 'That is P(both red); the condition already tells you the first was red.'],
        ],
        explanation: 'After a red ball is removed, 2 red remain among 4 balls: $\\frac{2}{4} = \\frac{1}{2}$.',
        hints: ['What is left in the bag after the first draw?', 'Count the red balls among those left.'],
      },
      {
        level: 3,
        stem: 'In a class of 30, 12 students play chess and 20 play piano; 8 play both. What is $P(\\text{piano} \\mid \\text{chess})$?',
        options: [
          ['2/3', null],
          ['2/5', 'prob-cond-reversed', 'That is P(chess | piano): the condition is chess, so divide by the 12 chess players.'],
          ['4/15', 'prob-cond-joint', 'That is P(chess and piano); given chess, divide by the 12 chess players, not by 30.'],
        ],
        explanation: 'Restrict to the 12 chess players: 8 of them play piano, so $\\frac{8}{12} = \\frac{2}{3}$.',
        hints: ['Which group of students does the condition restrict you to?', 'Among that group, how many play piano?'],
      },
      {
        level: 3,
        stem: '$P(A \\mid B)$ is always equal to $P(B \\mid A)$.',
        options: [
          ['True', 'prob-cond-reversed', 'They divide by different events: P(A | B) divides by P(B), and P(B | A) by P(A).'],
          ['False', null],
        ],
        explanation: '$P(A \\mid B) = \\frac{P(A \\cap B)}{P(B)}$ and $P(B \\mid A) = \\frac{P(A \\cap B)}{P(A)}$. They are equal only when $P(A) = P(B)$.',
        hints: ['Write both with the definition.', 'What does each one divide by?'],
      },
      {
        level: 4,
        stem: '$P(A \\cap B) = 0.12$ and $P(B) = 0.4$. What is $P(A \\mid B)$?',
        options: [
          ['0.3', null],
          ['0.12', 'prob-cond-joint', 'That is P(A and B); divide it by P(B).'],
          ['0.048', 'prob-cond-wrong-base', 'Conditioning divides by P(B); it doesn’t multiply.'],
        ],
        explanation: '$P(A \\mid B) = \\frac{0.12}{0.4} = 0.3$.',
        hints: ['Use the definition of conditional probability.', 'Which probability goes in the denominator?'],
      },
      {
        level: 2,
        stem: 'A fair die is rolled and you are told the result is even. What is the probability that it is a six? Give a fraction.',
        answer: '1/3',
        acceptable: ['one third'],
        explanation: 'The possible results are now 2, 4 and 6, equally likely, so $P(6 \\mid \\text{even}) = \\frac{1}{3}$.',
        hints: ['Which results are still possible?', 'How many of them are a six?'],
      },
      {
        level: 3,
        stem: '$P(A \\cap B) = 0.2$ and $P(A) = 0.5$. What is $P(B \\mid A)$?',
        answer: '0.4',
        acceptable: ['2/5'],
        explanation: '$P(B \\mid A) = \\frac{P(A \\cap B)}{P(A)} = \\frac{0.2}{0.5} = 0.4$.',
        hints: ['Divide the joint probability by the probability of the condition.', 'Here the condition is A.'],
      },
    ],
  },
  {
    slug: 'independence',
    name: 'Independence',
    summary: 'Events that don’t affect each other: multiplying probabilities, and why past results don’t change a fair coin.',
    prerequisites: ['conditional'],
    objectives: ['Test whether two events are independent', 'Multiply probabilities for independent events', 'Avoid the gambler’s fallacy'],
    misconceptions: [
      { id: 'prob-gamblers-fallacy', description: 'Believes past independent results change the next one (a coin is "due" a tail)' },
      { id: 'prob-multiply-dependent', description: 'Multiplies unconditional probabilities for dependent events, or misreads the definition of independence' },
      { id: 'prob-indep-add', description: 'Adds probabilities for "both happen" instead of multiplying' },
    ],
    lesson:
      'Events $A$ and $B$ are **independent** when knowing one doesn’t change the chance of the other: $P(A \\mid B) = P(A)$, which is the same as $P(A \\cap B) = P(A)\\,P(B)$. Repeated tosses of a coin are independent, so past results don’t make any outcome "due". When events are dependent (drawing without replacement), multiply by the **conditional** probability instead: $P(A \\cap B) = P(A)\\,P(B \\mid A)$.',
    items: [
      {
        level: 1,
        stem: 'A fair coin has landed heads 5 times in a row. What is the probability that the next toss is heads?',
        options: [
          ['1/2', null],
          ['Less than 1/2', 'prob-gamblers-fallacy', 'The coin has no memory: tails is never "due".'],
          ['More than 1/2', 'prob-gamblers-fallacy', 'A fair coin doesn’t get "hot"; each toss is independent.'],
        ],
        explanation: 'Tosses are independent, so the next toss is heads with probability $\\frac{1}{2}$ whatever came before.',
        hints: ['Does the coin remember earlier tosses?', 'What is the chance of heads on any single toss?'],
      },
      {
        level: 2,
        stem: '$A$ and $B$ are independent, with $P(A) = 0.3$ and $P(B) = 0.5$. What is the probability that both happen?',
        options: [
          ['0.15', null],
          ['0.8', 'prob-indep-add', 'For both to happen, multiply; adding is for "or" with exclusive events.'],
          ['0.4', 'prob-indep-add', 'Averaging doesn’t combine probabilities; multiply for "both".'],
        ],
        explanation: 'Independent: $P(A \\cap B) = 0.3 \\times 0.5 = 0.15$.',
        hints: ['Which rule applies to "both" for independent events?', 'Should the answer be smaller or larger than each probability?'],
      },
      {
        level: 3,
        stem: 'Two cards are drawn without replacement from a standard 52-card deck. What is the probability that both are aces?',
        options: [
          ['1/221', null],
          ['1/169', 'prob-multiply-dependent', 'Without replacement the second draw depends on the first: 3 aces remain among 51 cards.'],
          ['2/13', 'prob-indep-add', 'For "both", multiply the probabilities; don’t add them.'],
        ],
        explanation: '$\\frac{4}{52} \\times \\frac{3}{51} = \\frac{12}{2652} = \\frac{1}{221}$.',
        hints: ['After an ace is drawn, how many aces and cards are left?', 'Multiply by the conditional probability of the second ace.'],
      },
      {
        level: 3,
        stem: '$A$ and $B$ (with $P(B) > 0$) are independent exactly when $P(A \\mid B) = P(A)$.',
        options: [
          ['True', null],
          ['False', 'prob-multiply-dependent', 'Knowing B doesn’t change the chance of A: that is exactly what independence means.'],
        ],
        explanation: 'If $P(A \\mid B) = P(A)$ then $P(A \\cap B) = P(B)\\,P(A \\mid B) = P(A)\\,P(B)$, the product rule for independence.',
        hints: ['What does independence say about learning that B happened?', 'Use the multiplication rule.'],
      },
      {
        level: 2,
        stem: 'A fair coin is tossed 4 times. What is the probability that every toss is heads? Give a fraction.',
        answer: '1/16',
        acceptable: ['0.0625'],
        explanation: 'The tosses are independent: $\\left(\\frac{1}{2}\\right)^4 = \\frac{1}{16}$.',
        hints: ['The tosses are independent.', 'Multiply the chance of heads on one toss by itself, once per toss.'],
      },
      {
        level: 3,
        stem: '$A$ and $B$ are independent, with $P(A) = 0.4$ and $P(B) = 0.5$. What is $P(A \\cup B)$?',
        answer: '0.7',
        acceptable: ['7/10'],
        explanation: '$P(A \\cap B) = 0.4 \\times 0.5 = 0.2$, so $P(A \\cup B) = 0.4 + 0.5 - 0.2 = 0.7$.',
        hints: ['Find P(A and B) first, using independence.', 'Then use the addition rule.'],
      },
    ],
  },
  {
    slug: 'bayes',
    name: 'Bayes’ rule',
    summary: 'Turning $P(B \\mid A)$ into $P(A \\mid B)$ with the law of total probability, and why base rates matter.',
    prerequisites: ['conditional'],
    objectives: ['Use the law of total probability', 'Apply Bayes’ rule', 'Account for the base rate'],
    misconceptions: [
      { id: 'prob-base-rate', description: 'Ignores the base rate (prior), so a positive test on a rare condition looks almost certain' },
      { id: 'prob-bayes-reversed', description: 'Reports $P(\\text{evidence} \\mid \\text{cause})$ when asked for $P(\\text{cause} \\mid \\text{evidence})$' },
      { id: 'prob-bayes-total', description: 'Gets the total probability of the evidence wrong (leaves out a case, or doesn’t divide by it)' },
    ],
    lesson:
      '**Total probability:** $P(B) = P(B \\mid A)P(A) + P(B \\mid A^c)P(A^c)$, adding up every way $B$ can happen. **Bayes’ rule:** $P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}$. When $A$ is rare, even an accurate test gives many false positives from the large group without $A$, so $P(A \\mid B)$ can stay small.',
    items: [
      {
        level: 3,
        stem: '1% of people have a condition. A test is positive for 90% of people with it, and for 9% of people without it. A person tests positive. The probability that they have the condition is closest to:',
        options: [
          ['9%', null],
          ['90%', 'prob-bayes-reversed', 'That is P(positive | condition); the question asks for P(condition | positive).'],
          ['91%', 'prob-base-rate', 'Most positives come from the 99% without the condition, so the chance stays low.'],
        ],
        explanation:
          '$P(+) = 0.9 \\times 0.01 + 0.09 \\times 0.99 = 0.0981$, so $P(\\text{condition} \\mid +) = \\frac{0.009}{0.0981} \\approx 0.092$, about 9%.',
        hints: ['Of 1000 people, how many have the condition and test positive?', 'How many without it test positive too?'],
      },
      {
        level: 3,
        stem: 'With the same test (1% prevalence, 90% positive with the condition, 9% positive without it), what is the overall probability of a positive result?',
        options: [
          ['0.0981', null],
          ['0.009', 'prob-bayes-total', 'That counts only true positives; add the false positives from the 99% without the condition.'],
          ['0.0891', 'prob-bayes-total', 'That counts only false positives; add the true positives too.'],
        ],
        explanation: '$P(+) = 0.9 \\times 0.01 + 0.09 \\times 0.99 = 0.009 + 0.0891 = 0.0981$.',
        hints: ['A positive result can come from two groups.', 'Weight each group’s positive rate by the size of the group, then add.'],
      },
      {
        level: 2,
        stem: 'If a test is very accurate, a positive result means you almost certainly have the condition, however rare the condition is.',
        options: [
          ['True', 'prob-base-rate', 'For a rare condition, false positives from the many healthy people can outnumber the true positives.'],
          ['False', null],
        ],
        explanation: 'Bayes’ rule multiplies by the prior $P(A)$. When it is tiny, $P(A \\mid +)$ can be small even for an accurate test.',
        hints: ['Think about how many healthy people there are compared with sick ones.', 'Where do most positive results come from?'],
      },
      {
        level: 4,
        stem: 'A box is picked at random: box A holds 3 red and 1 blue ball, box B holds 1 red and 3 blue. One ball is drawn and it is red. What is the probability the ball came from box A?',
        options: [
          ['3/4', null],
          ['3/8', 'prob-bayes-total', 'That is P(box A and red); divide it by the total P(red) = 1/2.'],
          ['1/2', 'prob-base-rate', 'The red ball is evidence: box A has more red balls, so the probability moves above the prior of 1/2.'],
        ],
        explanation:
          '$P(\\text{red}) = \\frac{1}{2} \\cdot \\frac{3}{4} + \\frac{1}{2} \\cdot \\frac{1}{4} = \\frac{1}{2}$, so $P(A \\mid \\text{red}) = \\frac{3/8}{1/2} = \\frac{3}{4}$.',
        hints: ['Find the probability of drawing red overall.', 'Apply Bayes’ rule with that as the denominator.'],
      },
      {
        level: 3,
        stem: '$P(B) = 0.5$, $P(A \\mid B) = 0.4$ and $P(A) = 0.25$. What is $P(B \\mid A)$?',
        answer: '0.8',
        acceptable: ['4/5'],
        explanation: '$P(B \\mid A) = \\frac{P(A \\mid B)\\,P(B)}{P(A)} = \\frac{0.4 \\times 0.5}{0.25} = 0.8$.',
        hints: ['Write down Bayes’ rule with A and B swapped round.', 'The numerator is P(A | B) × P(B).'],
      },
      {
        level: 4,
        stem: 'Machine X makes 60% of a factory’s parts and machine Y makes 40%. 2% of X’s parts and 5% of Y’s parts are defective. A part is defective: what is the probability that Y made it?',
        answer: '5/8',
        acceptable: ['0.625'],
        explanation: '$P(D) = 0.6 \\times 0.02 + 0.4 \\times 0.05 = 0.032$, so $P(Y \\mid D) = \\frac{0.02}{0.032} = 0.625$.',
        hints: ['Find the overall defect rate with the law of total probability.', 'Then divide the share of defective parts that come from Y by it.'],
      },
    ],
  },
  {
    slug: 'expectation',
    name: 'Expected value',
    summary: 'The long-run average of a random variable: a probability-weighted sum, and linearity of expectation.',
    prerequisites: ['probability-rules'],
    objectives: ['Compute an expected value as a weighted sum', 'Use linearity of expectation'],
    misconceptions: [
      { id: 'prob-ev-unweighted', description: 'Averages or sums the outcomes without weighting them by their probabilities' },
      { id: 'prob-ev-must-occur', description: 'Believes the expected value must be one of the possible outcomes' },
      { id: 'prob-ev-linearity', description: 'Doesn’t apply linearity: $E[aX + Y] = aE[X] + E[Y]$ for any $X$ and $Y$' },
    ],
    lesson:
      'The **expected value** is $E[X] = \\sum_x x\\,P(X = x)$: each value weighted by its probability. It is the long-run average, so it need not be a value $X$ can take (a die has $E[X] = 3.5$). **Linearity:** $E[aX + bY] = aE[X] + bE[Y]$ for any random variables, independent or not.',
    items: [
      {
        level: 1,
        stem: 'What is the expected value of one roll of a fair six-sided die?',
        options: [
          ['3.5', null],
          ['3', 'prob-ev-must-occur', 'The expected value doesn’t have to be a face you can roll.'],
          ['21', 'prob-ev-unweighted', 'That is the sum of the faces; weight each face by its probability of 1/6.'],
        ],
        explanation: '$E[X] = \\frac{1 + 2 + 3 + 4 + 5 + 6}{6} = 3.5$.',
        hints: ['Weight each face by its probability.', 'Every face has the same probability.'],
      },
      {
        level: 2,
        stem: 'A game wins you 10 points with probability 0.2 and loses you 2 points otherwise. What is the expected number of points per game?',
        options: [
          ['0.4', null],
          ['4', 'prob-ev-unweighted', 'Averaging 10 and −2 ignores that losing is four times as likely as winning.'],
          ['2', 'prob-ev-unweighted', 'That counts only the win; the loss happens 80% of the time and must be included.'],
        ],
        explanation: '$E = 10 \\times 0.2 + (-2) \\times 0.8 = 2 - 1.6 = 0.4$.',
        hints: ['Multiply each result by its probability.', 'The loss is a negative value.'],
      },
      {
        level: 3,
        stem: '$E[X] = 3$ and $E[Y] = 5$. What is $E[2X + Y]$?',
        options: [
          ['11', null],
          ['8', 'prob-ev-linearity', 'Scaling X by 2 scales its expected value by 2.'],
          [
            'It can’t be found without knowing whether X and Y are independent',
            'prob-ev-linearity',
            'Linearity of expectation holds for any X and Y, independent or not.',
          ],
        ],
        explanation: 'By linearity, $E[2X + Y] = 2E[X] + E[Y] = 6 + 5 = 11$.',
        hints: ['Expectation is linear.', 'Does linearity need independence?'],
      },
      {
        level: 2,
        stem: 'An expected value must be one of the values the random variable can take.',
        options: [
          ['True', 'prob-ev-must-occur', 'It is a long-run average: the expected number of heads in 3 tosses is 1.5.'],
          ['False', null],
        ],
        explanation: 'An expected value is a weighted average and can fall between possible values, such as $3.5$ for a die.',
        hints: ['Think of the average roll of a die.', 'Can you roll that number?'],
      },
      {
        level: 2,
        stem: 'Two fair dice are rolled. What is the expected value of their sum?',
        answer: '7',
        acceptable: ['seven'],
        explanation: 'Each die has $E = 3.5$, and by linearity the sum has $3.5 + 3.5 = 7$.',
        hints: ['Find the expected value of one die.', 'Expectation adds across the dice.'],
      },
      {
        level: 3,
        stem: 'A raffle ticket wins 50 points with probability 0.02, 5 points with probability 0.1, and nothing otherwise. What are the expected winnings per ticket?',
        answer: '1.5',
        acceptable: ['3/2'],
        explanation: '$E = 50 \\times 0.02 + 5 \\times 0.1 + 0 = 1 + 0.5 = 1.5$ points.',
        hints: ['Multiply each prize by its probability.', 'Winning nothing adds zero.'],
      },
    ],
  },
  {
    slug: 'binomial',
    name: 'The binomial distribution',
    summary: 'Counting successes in a fixed number of independent trials with the same success probability.',
    prerequisites: ['counting', 'independence', 'expectation'],
    objectives: ['Recognise a binomial setting', 'Compute $P(X = k)$ with the binomial formula', 'Use the mean $np$'],
    misconceptions: [
      { id: 'prob-binom-no-coeff', description: 'Leaves out the $\\binom{n}{k}$ factor, computing the probability of one particular order only' },
      {
        id: 'prob-binom-conditions',
        description: 'Uses the binomial model when trials aren’t independent, the number of trials isn’t fixed, or outcomes aren’t success/failure',
      },
      { id: 'prob-binom-mean', description: 'Gets the mean wrong (uses $p$, $n/2$ or the most likely count as a probability)' },
    ],
    lesson:
      'If $X$ counts successes in $n$ independent trials, each a success with the same probability $p$, then $X \\sim \\text{Bin}(n, p)$ and $P(X = k) = \\binom{n}{k} p^k (1-p)^{n-k}$. The factor $\\binom{n}{k}$ counts the orders the $k$ successes can come in. The mean is $E[X] = np$, by linearity over the $n$ trials.',
    items: [
      {
        level: 2,
        stem: 'A basketball player makes each free throw with probability 0.3, independently. In 20 throws, what is the expected number made?',
        options: [
          ['6', null],
          ['0.3', 'prob-binom-mean', 'That is the chance per throw; multiply by the 20 throws.'],
          ['10', 'prob-binom-mean', 'n/2 is the mean only when p = 1/2.'],
        ],
        explanation: '$E[X] = np = 20 \\times 0.3 = 6$.',
        hints: ['Each throw adds its own expected value.', 'Multiply the number of throws by the chance per throw.'],
      },
      {
        level: 3,
        stem: 'A fair coin is tossed 4 times. What is the probability of exactly 2 heads?',
        options: [
          ['3/8', null],
          ['1/16', 'prob-binom-no-coeff', 'That is one particular order, such as HHTT; six orders give two heads.'],
          ['1/2', 'prob-binom-mean', 'Two heads is the average count, but the probability of getting exactly that is not 1/2.'],
        ],
        explanation: '$\\binom{4}{2}\\left(\\frac{1}{2}\\right)^4 = \\frac{6}{16} = \\frac{3}{8}$.',
        hints: ['How many orders of four tosses have exactly two heads?', 'Each order has the same probability.'],
      },
      {
        level: 3,
        stem: 'Which of these counts has a binomial distribution?',
        options: [
          ['The number of sixes in 10 rolls of a fair die', null],
          [
            'The number of aces in 5 cards drawn without replacement',
            'prob-binom-conditions',
            'Without replacement, the chance of an ace changes from draw to draw.',
          ],
          ['The number of rolls until the first six', 'prob-binom-conditions', 'The number of trials isn’t fixed in advance.'],
          ['The total of the faces in 10 rolls', 'prob-binom-conditions', 'A binomial counts successes; a total of faces isn’t a count of successes.'],
        ],
        explanation: 'Ten rolls is a fixed number of independent trials, each a "six" with the same probability $\\frac{1}{6}$.',
        hints: ['Check: fixed number of trials, independent, same success probability.', 'Is each trial a success or a failure?'],
      },
      {
        level: 4,
        stem: '$X \\sim \\text{Bin}(5, 0.2)$. What is $P(X = 1)$?',
        options: [
          ['0.4096', null],
          ['0.08192', 'prob-binom-no-coeff', 'That is one order (the success first); the success can be in any of 5 places.'],
          ['1', 'prob-binom-mean', 'np = 1 is the mean count, not the probability of exactly one success.'],
        ],
        explanation: '$\\binom{5}{1}(0.2)(0.8)^4 = 5 \\times 0.2 \\times 0.4096 = 0.4096$.',
        hints: ['How many positions can the single success be in?', 'Multiply that by the probability of one particular order.'],
      },
      {
        level: 2,
        stem: '$X \\sim \\text{Bin}(12, 0.25)$. What is $E[X]$?',
        answer: '3',
        acceptable: ['three'],
        explanation: '$E[X] = np = 12 \\times 0.25 = 3$.',
        hints: ['The mean of a binomial is a product.', 'Multiply the number of trials by the chance per trial.'],
      },
      {
        level: 3,
        stem: 'A fair coin is tossed 5 times. What is the probability of exactly 2 heads? Give a fraction.',
        answer: '5/16',
        acceptable: ['10/32', '0.3125'],
        explanation: '$\\binom{5}{2}\\left(\\frac{1}{2}\\right)^5 = \\frac{10}{32} = \\frac{5}{16}$.',
        hints: ['How many orders of five tosses have exactly two heads?', 'Each order has probability one half to the fifth power.'],
      },
    ],
  },
];
