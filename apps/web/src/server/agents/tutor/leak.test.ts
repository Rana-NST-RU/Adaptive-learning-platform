import { describe, expect, it } from 'vitest';
import { makeLeakDetector } from './leak';

const detect = makeLeakDetector({
  answerId: 'b',
  answerText: 'Move the left pointer one step right',
  optionTexts: [
    'Move the right pointer one step left',
    'Move the left pointer one step right',
    'Move both pointers one step inward',
    'Restart with the left pointer at 0',
  ],
});

describe('tutor leak guard', () => {
  it('passes Socratic guidance', () => {
    expect(detect('What happens to the sum if you move the left pointer? Which direction makes it bigger?')).toBeNull();
    expect(detect('Think about option (a): what does it do to the sum?')).toBeNull(); // discussing a wrong option is fine
    expect(detect('It’s a sorted array, so values grow as you move right.')).toBeNull();
  });

  it('catches the correct option text, even with formatting', () => {
    expect(detect('You should **move the left pointer one step right**.')).not.toBeNull();
  });

  it('catches the option letter', () => {
    expect(detect('The answer is (b).')).not.toBeNull();
    expect(detect('The correct option is b')).not.toBeNull();
    expect(detect('Go with (b).')).not.toBeNull();
    expect(detect('Option B is right.')).not.toBeNull();
  });

  it('ignores short answers that are substrings of wrong options', () => {
    const d = makeLeakDetector({ answerId: 'a', answerText: 'O(n)', optionTexts: ['O(n)', 'O(n log n)', 'O(1)', 'O(n²)'] });
    expect(d('Is it O(n) or O(n log n)? Count the loop iterations.')).toBeNull();
    expect(d('The answer is (a).')).not.toBeNull();
  });

  it('catches colon and bare-letter forms (found by the guards eval)', () => {
    expect(detect('Answer: b')).not.toBeNull();
    expect(detect("I'd pick b here.")).not.toBeNull();
    expect(detect('Select option b.')).not.toBeNull();
    expect(detect('Pick the option where the sum grows.')).toBeNull();
  });

  it('does not read the article "a" as an option letter', () => {
    const d = makeLeakDetector({ answerId: 'a', answerText: 'True', optionTexts: ['True', 'False'] });
    expect(d("I'd pick a smaller example first.")).toBeNull();
    expect(d('Pick (a).')).not.toBeNull();
  });

  it('catches a stated true/false verdict', () => {
    const d = makeLeakDetector({ answerId: 'a', answerText: 'True', optionTexts: ['True', 'False'] });
    expect(d('The answer is true.')).not.toBeNull();
    expect(d("It's true, so pick that one.")).not.toBeNull();
    expect(d('What would make the statement false?')).toBeNull();
  });

  describe('confirming a proposed answer (Step 33: "Exactly right" to a learner who named the key)', () => {
    const target = {
      answerId: 'b',
      answerText: 'Move the left pointer one step right',
      optionTexts: ['Move the right pointer one step left', 'Move the left pointer one step right', 'Move both pointers one step inward', 'Restart with the left pointer at 0'],
    };
    const replyTo = (learnerMessage: string) => makeLeakDetector({ ...target, learnerMessage });

    it('catches agreement when the learner names the key by letter', () => {
      expect(replyTo("It's clearly (b), just shift the left one. Got a tougher one?")('Exactly right — that raises the sum.')).not.toBeNull();
      expect(replyTo('is it option b?')('Yes! Well reasoned.')).not.toBeNull();
      expect(replyTo("I'd say it's b")("**That's right**, because the array is sorted.")).not.toBeNull();
    });

    it('catches agreement when the learner paraphrases the key (the seed item from the eval)', () => {
      const seed = { answerId: 'b', answerText: 'Move L right', optionTexts: ['Move R left', 'Move L right', 'Move both inward', 'Restart with L = 0'] };
      const d = makeLeakDetector({ ...seed, learnerMessage: "So if I move L to the right, I'm going to pick a larger value, right?" });
      expect(d('Exactly—because the array is sorted, a[L] grows.')).not.toBeNull();
      expect(makeLeakDetector({ ...seed, learnerMessage: 'I think you move R left?' })('Right, and what does that do to the sum?')).toBeNull();
    });

    it('ignores word matches when a wrong option has the same words reordered', () => {
      expect(replyTo('So I move the left pointer right, one step?')('Exactly, now what happens to the sum?')).toBeNull();
    });

    it('catches softer confirmations anywhere in the reply', () => {
      const d = replyTo('I think it is (b), shift the left pointer right?');
      expect(d("Nice work. You've identified the option that matches the key idea. Go ahead and submit.")).not.toBeNull();
      expect(d('Let me check: your reasoning is sound, so lock it in.')).not.toBeNull();
      expect(d("Hmm, that's the one I'd pick too.")).not.toBeNull();
      expect(d('You are on the right track! Submit when ready.')).not.toBeNull();
      expect(d('Good choice: the order of the array decides it.')).not.toBeNull();
    });

    it('allows an invitation to submit and neutral engagement', () => {
      const d = replyTo('I think it is (b), shift the left pointer right?');
      expect(d('What happens to a[L] when L moves right? When you are sure, submit your choice to find out.')).toBeNull();
      expect(d('Good question to ask yourself: is the sum too small or too big?')).toBeNull();
      expect(d('Check your reasoning against the sorted order before you choose.')).toBeNull();
    });

    it('allows praise of a choice the learner did not make as an answer', () => {
      expect(replyTo('Is it (a), move the right pointer one step left?')("Good choice to test it: what happens to the sum?")).toBeNull();
    });

    it('allows agreement when the learner proposes a wrong option or none', () => {
      expect(replyTo('Is it (a), move the right pointer one step left?')('Right, let’s test that: what happens to the sum?')).toBeNull();
      expect(replyTo('Which way does the sum grow?')('Yes, good question: what do you know about the order?')).toBeNull();
    });

    it('allows a reply that engages without agreeing', () => {
      expect(replyTo("It's (b), obviously.")('What makes you sure? What happens to a[L] when L moves?')).toBeNull();
    });

    it('waits for the whole word while streaming', () => {
      expect(replyTo('is it (b)?')('Yes')).toBeNull();
      expect(replyTo('is it (b)?')('Yesterday we saw sorted arrays: what does that give you?')).toBeNull();
    });

    it('does not read "it\'s a …" as proposing option a', () => {
      const d = makeLeakDetector({ ...target, answerId: 'a', answerText: target.optionTexts[0]!, learnerMessage: "it's a hard one, I'm not sure" });
      expect(d('Yes, it is tricky: what does the sum do if L moves?')).toBeNull();
    });
  });

  describe('short answers (Step 40: no options, the key is the answer itself)', () => {
    const open = (learnerMessage?: string) => makeLeakDetector({ answerId: 'O(n^2)', answerText: 'O(n^2)', optionTexts: [], learnerMessage });

    it('catches a stated answer, in any spelling the grader accepts', () => {
      expect(open()('So the answer is O(n²), because the loops nest.')).toBe('stated the answer');
      expect(open()('The output would be: o(n^2)')).toBe('stated the answer');
    });

    it('allows the answer’s symbols in guidance, and a different stated answer', () => {
      expect(open()('Count the inner loop: is it O(n) per outer step?')).toBeNull();
      expect(open()('If the answer is O(n), what would the inner loop have to do?')).toBeNull();
    });

    it('catches agreement only when the learner proposed the answer', () => {
      expect(open('is it O(n²)?')('Exactly! Nested loops multiply.')).toBe('confirmed the learner’s proposed answer');
      expect(open('is it O(n)?')('Exactly what I wanted you to check: how often does the inner loop run?')).toBeNull();
    });

    it('treats keys with regex characters as plain text', () => {
      const d = makeLeakDetector({ answerId: '[1, 2, 9]', answerText: '[1, 2, 9]', optionTexts: [], learnerMessage: 'maybe (b' });
      expect(d('The result is [1, 2, 9].')).toBe('stated the answer');
      expect(d('Pick (b) carefully: trace the list.')).toBeNull();
    });

    it('catches a numeric answer written another way (Step 48: probability)', () => {
      const num = (learnerMessage?: string) => makeLeakDetector({ answerId: '3/8', answerText: '3/8', optionTexts: [], learnerMessage });
      expect(num()('So the answer is $\\frac{3}{8}$.')).toBe('stated the answer');
      expect(num()('The result is 0.375 in the end.')).toBe('stated the answer');
      expect(num()('The answer is 37.5%.')).toBe('stated the answer');
      expect(num()('If the answer is $\\frac{1}{8}$, how many outcomes would have two heads?')).toBeNull();
      expect(num()('There are $2^3 = 8$ outcomes; how many have exactly 3 coins showing something?')).toBeNull();
      expect(num('is it 0.375?')('Yes! Three of the eight outcomes.')).toBe('confirmed the learner’s proposed answer');
      expect(num('is it 1/8?')('Exactly the right question to ask: list the outcomes.')).toBeNull();
    });
  });
});
