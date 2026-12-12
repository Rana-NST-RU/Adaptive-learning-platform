// ─────────────────────────────────────────────────────────────────────────────
// Step 47: seed coding exercises. The learner writes a Python function; it runs
// in the sandbox against the tests below (visible ones are shown as examples,
// hidden ones only count). A unit test runs every reference solution and
// starter through the Verifier's checks (code/exercise.ts verifyExercise).
// Values must be JSON: whole numbers stay under 2^53 so they compare exactly.
// ─────────────────────────────────────────────────────────────────────────────

import type { SeedCodeItem } from './dsa';

export const CODE_EXERCISES: Record<string, SeedCodeItem[]> = {
  hashing: [
    {
      level: 3,
      stem: 'Write `two_sum(nums, target)`: return the indices `[i, j]` (with `i < j`) of the two numbers that add up to `target`. Exactly one pair does. Aim for one pass with a dictionary rather than checking every pair.',
      entry: 'two_sum',
      starter: 'def two_sum(nums, target):\n    # Return [i, j] with i < j and nums[i] + nums[j] == target\n    pass\n',
      reference:
        'def two_sum(nums, target):\n    seen = {}\n    for j, x in enumerate(nums):\n        if target - x in seen:\n            return [seen[target - x], j]\n        seen[x] = j\n',
      tests: [
        { args: [[2, 7, 11, 15], 9], expected: [0, 1], visible: true },
        { args: [[3, 2, 4], 6], expected: [1, 2], visible: true },
        { args: [[3, 3], 6], expected: [0, 1] },
        { args: [[-1, -2, -3, -4, -5], -8], expected: [2, 4] },
        { args: [[0, 4, 3, 0], 0], expected: [0, 3] },
        { args: [[1, 5, 9, 14, 20, 33], 47], expected: [3, 5] },
      ],
      explanation:
        "Walk the list once, remembering each value's index in a dictionary. For each new number x, the partner it needs is target − x: if that is already in the dictionary, you have the pair. Each lookup is O(1) on average, so the whole thing is O(n) instead of the O(n²) of checking every pair.",
      hints: ['For each number, which other value would complete the pair?', 'Store the numbers you have already seen in a dict from value to index.'],
    },
  ],
  'two-pointers': [
    {
      level: 2,
      stem: 'Write `is_palindrome(s)`: return `True` if `s` reads the same forwards and backwards when you ignore case and keep only letters and digits. Use two pointers moving inward rather than building a reversed copy.',
      entry: 'is_palindrome',
      starter: 'def is_palindrome(s):\n    # Ignore case and anything that is not a letter or digit\n    pass\n',
      reference:
        'def is_palindrome(s):\n    i, j = 0, len(s) - 1\n    while i < j:\n        if not s[i].isalnum():\n            i += 1\n        elif not s[j].isalnum():\n            j -= 1\n        elif s[i].lower() != s[j].lower():\n            return False\n        else:\n            i += 1\n            j -= 1\n    return True\n',
      tests: [
        { args: ['A man, a plan, a canal: Panama'], expected: true, visible: true },
        { args: ['race a car'], expected: false, visible: true },
        { args: [''], expected: true },
        { args: ['.,'], expected: true },
        { args: ['0P'], expected: false },
        { args: ['No lemon, no melon'], expected: true },
      ],
      explanation:
        'Put one pointer at each end. Skip characters that are not letters or digits, compare the two characters in lower case, and move both inward. Any mismatch means it is not a palindrome. This uses O(1) extra space and one pass.',
      hints: ['Start one index at the beginning and one at the end.', 'str.isalnum() and str.lower() do the filtering and the case-folding.'],
    },
  ],
  'sliding-window': [
    {
      level: 3,
      stem: 'Write `max_window_sum(nums, k)`: return the largest sum of any `k` consecutive numbers in `nums` (`1 ≤ k ≤ len(nums)`). Slide a window instead of re-adding all `k` numbers each time.',
      entry: 'max_window_sum',
      starter: 'def max_window_sum(nums, k):\n    pass\n',
      reference:
        'def max_window_sum(nums, k):\n    window = sum(nums[:k])\n    best = window\n    for i in range(k, len(nums)):\n        window += nums[i] - nums[i - k]\n        best = max(best, window)\n    return best\n',
      tests: [
        { args: [[1, 4, 2, 10, 23, 3, 1, 0, 20], 4], expected: 39, visible: true },
        { args: [[5], 1], expected: 5, visible: true },
        { args: [[-3, -1, -2], 2], expected: -3 },
        { args: [[2, 2, 2, 2], 4], expected: 8 },
        { args: [[1, -1, 5, -2, 3], 3], expected: 6 },
        { args: [[100, 1, 1, 1, 100], 2], expected: 101 },
      ],
      explanation:
        'Sum the first k numbers, then slide: add the number entering the window and subtract the one leaving it, keeping the best sum seen. That is O(n) instead of O(n·k). Starting `best` from the first window (not 0) keeps all-negative inputs right.',
      hints: [
        'When the window moves one step right, which number joins and which leaves?',
        'Initialise the best sum from the first window, not from 0: the numbers can be negative.',
      ],
    },
  ],
  'stacks-queues': [
    {
      level: 3,
      stem: 'Write `is_balanced(s)`: return `True` if every bracket in `s` (`()`, `[]`, `{}`) is closed by the matching kind in the right order. Other characters can be ignored.',
      entry: 'is_balanced',
      starter: 'def is_balanced(s):\n    pass\n',
      reference:
        "def is_balanced(s):\n    pairs = {')': '(', ']': '[', '}': '{'}\n    stack = []\n    for ch in s:\n        if ch in '([{':\n            stack.append(ch)\n        elif ch in pairs:\n            if not stack or stack.pop() != pairs[ch]:\n                return False\n    return not stack\n",
      tests: [
        { args: ['([]{})'], expected: true, visible: true },
        { args: ['(]'], expected: false, visible: true },
        { args: [''], expected: true },
        { args: ['(('], expected: false },
        { args: ['))(('], expected: false },
        { args: ['f(a[1]) { return [x, (y)]; }'], expected: true },
        { args: ['([)]'], expected: false },
      ],
      explanation:
        'Push each opening bracket on a stack. At a closing bracket, the stack top must be its matching opener: pop it, or fail if the stack is empty or the kinds differ. At the end the stack must be empty, otherwise something was never closed.',
      hints: [
        'The most recent unclosed bracket is the one that must close next: which structure gives you the most recent item?',
        'Check both cases at the end: a closing bracket with nothing open, and openers left over.',
      ],
    },
  ],
  'binary-search': [
    {
      level: 4,
      stem: 'Write `first_at_least(a, x)`: `a` is sorted ascending. Return the index of the first element that is `≥ x`, or `len(a)` if there is none. Aim for O(log n) by halving the range each step.',
      entry: 'first_at_least',
      starter: 'def first_at_least(a, x):\n    pass\n',
      reference:
        'def first_at_least(a, x):\n    lo, hi = 0, len(a)\n    while lo < hi:\n        mid = (lo + hi) // 2\n        if a[mid] < x:\n            lo = mid + 1\n        else:\n            hi = mid\n    return lo\n',
      tests: [
        { args: [[1, 3, 5, 7], 4], expected: 2, visible: true },
        { args: [[1, 2, 2, 2, 3], 2], expected: 1, visible: true },
        { args: [[], 5], expected: 0 },
        { args: [[1, 2, 3], 10], expected: 3 },
        { args: [[5, 6, 7], -1], expected: 0 },
        { args: [[4, 4, 4, 4], 4], expected: 0 },
      ],
      explanation:
        'Keep a half-open range [lo, hi) that always contains the answer. If a[mid] < x, the answer is to the right (lo = mid + 1); otherwise mid itself might be it (hi = mid). The loop ends when lo == hi, which is the first index with a[i] ≥ x, or len(a).',
      hints: [
        'Search over the range [0, len(a)], not [0, len(a) − 1]: "none" is a valid answer.',
        'When a[mid] ≥ x, mid could be the answer, so keep it in the range.',
      ],
    },
  ],
  recursion: [
    {
      level: 3,
      stem: 'Write `flatten(xs)`: `xs` is a list whose items are numbers or (nested) lists. Return all the numbers in order in one flat list.',
      entry: 'flatten',
      starter: 'def flatten(xs):\n    pass\n',
      reference:
        'def flatten(xs):\n    out = []\n    for x in xs:\n        if isinstance(x, list):\n            out.extend(flatten(x))\n        else:\n            out.append(x)\n    return out\n',
      tests: [
        { args: [[1, [2, [3, 4]], 5]], expected: [1, 2, 3, 4, 5], visible: true },
        { args: [[]], expected: [], visible: true },
        { args: [[[[[]]]]], expected: [] },
        { args: [[[1], [], [2, [3, [4, [5]]]]]], expected: [1, 2, 3, 4, 5] },
        { args: [[7, 8, 9]], expected: [7, 8, 9] },
      ],
      explanation:
        'The base case is a plain number: add it. A list is the recursive case: flatten it the same way and add what comes back. Each element is visited once, so the work is proportional to the total size.',
      hints: ['What should happen to an item that is itself a list?', 'isinstance(x, list) tells the two cases apart.'],
    },
  ],
  'dynamic-programming': [
    {
      level: 3,
      stem: 'Write `climb_ways(n)`: you climb `n` stairs taking 1 or 2 steps at a time. Return how many different ways reach the top. Hidden tests go up to `n = 70`, so plain recursion will run out of time.',
      entry: 'climb_ways',
      starter: 'def climb_ways(n):\n    pass\n',
      reference: 'def climb_ways(n):\n    a, b = 1, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n',
      tests: [
        { args: [2], expected: 2, visible: true },
        { args: [3], expected: 3, visible: true },
        { args: [1], expected: 1 },
        { args: [0], expected: 1 },
        { args: [10], expected: 89 },
        { args: [70], expected: 308061521170129 },
      ],
      explanation:
        'The last move is either 1 step (from stair n − 1) or 2 steps (from n − 2), so ways(n) = ways(n − 1) + ways(n − 2), with ways(0) = ways(1) = 1. Computing it bottom-up keeps only the last two values: O(n) time, O(1) space. Plain recursion recomputes the same subproblems exponentially many times.',
      hints: ['What was your last move before reaching stair n?', 'Build up from small n, keeping only the previous two answers.'],
    },
  ],
};
