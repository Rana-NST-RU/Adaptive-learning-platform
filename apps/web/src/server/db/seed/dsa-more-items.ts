// ─────────────────────────────────────────────────────────────────────────────
// Step 40: more seed items, so a learner without an API key doesn't see the
// same three questions per concept on repeat. Per concept: two short-answer
// items (a value, an output or a complexity, graded by exact match after
// normalising, so `acceptable` lists likely spellings; commas, square
// brackets and ² vs ^2 are already the same after normalising) and one more
// multiple-choice item. Appended after the original items in dsa.ts.
// ─────────────────────────────────────────────────────────────────────────────

import type { SeedItem } from './dsa';

const ON2 = ['O(n*n)', 'O(n2)', 'n^2', 'n*n', 'quadratic'];
const ON = ['n', 'O(n) time', 'linear', 'linear time'];
const O1 = ['1', 'O(1) time', 'constant', 'constant time'];

export const MORE_ITEMS: Record<string, SeedItem[]> = {
  'big-o': [
    {
      level: 2,
      stem: 'What is the time complexity of this code? Answer in Big-O notation.',
      code: 'total = 0\nfor i in range(n):\n    for j in range(n):\n        total += i * j',
      answer: 'O(n^2)',
      acceptable: ON2,
      explanation: 'The inner loop runs n times for each of the n outer iterations, so the body runs n × n times: O(n²).',
      hints: ['How many times does the inner loop run for one value of i?', 'Nested loops multiply their counts.'],
    },
    {
      level: 3,
      stem: 'Simplify to Big-O: 4n³ + 10n² + 50n + 7.',
      answer: 'O(n^3)',
      acceptable: ['O(n*n*n)', 'O(n3)', 'n^3', 'cubic'],
      explanation: 'Keep only the fastest-growing term and drop its constant: 4n³ dominates, so the expression is O(n³).',
      hints: ['Which term grows fastest as n gets large?', 'Constant factors such as 4 are dropped.'],
    },
    {
      level: 3,
      stem: 'What is the simplified Big-O of 3n + n log n + 20?',
      options: [
        ['O(n log n)', null],
        ['O(3n + n log n)', 'bigo-constants', 'Lower-order terms and constants are dropped: n log n grows faster than 3n, so only it remains.'],
        ['O(n log n + 20)', 'bigo-constants', 'A constant like 20 never matters for growth; drop it.'],
        ['O(log n)', 'bigo-log-growth', 'n log n is n times log n, which grows faster than n, not slower.'],
      ],
      explanation: 'n log n grows faster than 3n and 20, so it is the dominant term: O(n log n).',
      hints: ['Compare how fast n log n and 3n grow for large n.', 'Keep only the dominant term.'],
    },
  ],
  arrays: [
    {
      level: 1,
      stem: 'What does this code print?',
      code: 'a = [4, 8, 15, 16, 23, 42]\nprint(a[len(a) - 2])',
      answer: '23',
      explanation: 'len(a) is 6, so a[4] is printed. With zero-based indexing, index 4 is the fifth element, 23.',
      hints: ['What is len(a)?', 'Indexes start at 0, so the last element is at len(a) − 1.'],
    },
    {
      level: 2,
      stem: 'A dynamic array holds 1,000 elements. You delete the element at index 0. How many elements must shift one position to the left?',
      answer: '999',
      acceptable: ['999 elements'],
      explanation:
        'Every element after index 0 moves one place left to close the gap: that is all the others, 1,000 − 1 = 999. This is why deleting at the front is O(n).',
      hints: ['Which elements sit after the deleted one?', 'Count everything except the deleted element.'],
    },
    {
      level: 2,
      stem: 'Which operation on a dynamic array of n elements is O(1)?',
      options: [
        ['Reading the element at index i', null],
        ['Inserting a new element at index 0', 'array-insert-o1', 'Every existing element has to move one place right first, which is O(n).'],
        ['Deleting the element at index n/2', 'array-shift-cost', 'Half of the elements shift left to close the gap, which is O(n).'],
        [
          'An append that triggers a resize',
          'array-amortized',
          'That one append copies all n elements into a bigger buffer: O(n). Only the amortized cost of appending is O(1).',
        ],
      ],
      explanation:
        'An array stores elements contiguously, so the address of index i is computed directly: reading it is O(1). Inserts and deletes that shift elements, and the resize step itself, are O(n).',
      hints: ['Which operation never has to move other elements?', 'The address of a[i] is start + i × element size.'],
    },
  ],
  hashing: [
    {
      level: 2,
      stem: 'A hash set holds n strings. What is the expected (average-case) time to check whether a given string is in it? Answer in Big-O notation.',
      answer: 'O(1)',
      acceptable: [...O1, 'O(1) expected', 'O(1) average'],
      explanation:
        'Hashing jumps straight to one bucket, and with a good hash function buckets hold O(1) entries on average, so a membership check is O(1) expected.',
      hints: ['Does a lookup scan the whole set, or one bucket?', 'Think about the average bucket size with a good hash function.'],
    },
    {
      level: 3,
      stem: 'What does this code print?',
      code: 'counts = {}\nfor ch in "banana":\n    counts[ch] = counts.get(ch, 0) + 1\nprint(counts["a"])',
      answer: '3',
      acceptable: ['three'],
      explanation: 'The loop counts each character: b once, a three times, n twice. counts["a"] is 3.',
      hints: ['counts.get(ch, 0) returns 0 for a character not seen yet.', 'Count the a’s in "banana".'],
    },
    {
      level: 3,
      stem: 'You must find the first value that repeats in a stream of n numbers, in O(n) expected time. What do you use?',
      options: [
        ['A hash set of the values seen so far', null],
        [
          'Compare each value with every earlier value',
          'hash-no-tradeoff',
          'That is O(n²). A hash set answers “seen before?” in O(1) expected, trading memory for time.',
        ],
        [
          'Sort the values, then scan neighbours',
          'hash-no-tradeoff',
          'Sorting costs O(n log n) and loses the arrival order you need to find the first repeat.',
        ],
        [
          'A hash map, then read its keys in sorted order to spot duplicates',
          'hash-ordered',
          'Hash maps don’t keep keys sorted, and you need arrival order, not sorted order.',
        ],
      ],
      explanation:
        'Walk the stream once; for each value, check the hash set (O(1) expected) and report it if present, otherwise add it. Total O(n) expected time, O(n) memory.',
      hints: ['What question do you ask about each new value?', 'Which structure answers “have I seen this?” in constant expected time?'],
    },
  ],
  'two-pointers': [
    {
      level: 2,
      stem: 'Sorted array [2, 3, 5, 8, 11], target 16. Converging pointers start at both ends and move as usual. Which two values do they find?',
      answer: '5 and 11',
      acceptable: ['5, 11', '(5, 11)', '5 + 11', '11 and 5', '11, 5'],
      explanation: '2 + 11 = 13 is too small, so L moves: 3 + 11 = 14 is still too small, so L moves again: 5 + 11 = 16 matches.',
      hints: ['Start with 2 + 11. Is that too small or too big?', 'When the sum is too small, move the left pointer right.'],
    },
    {
      level: 3,
      stem: 'Converging pointers on a sorted array of n elements: in the worst case, how many pointer moves happen in total before they meet? Give a formula in n.',
      answer: 'n - 1',
      acceptable: ['n-1'],
      explanation: 'Each step moves one pointer one place inward, and the gap between them starts at n − 1 positions, so there are at most n − 1 moves: O(n).',
      hints: ['How far apart are the pointers at the start?', 'Each move shrinks the gap by exactly one.'],
    },
    {
      level: 3,
      stem: '3Sum: find the values of any triple in an array of n numbers that sums to 0. What is the usual efficient approach?',
      options: [
        ['Sort, then for each element run converging two pointers on the elements after it: O(n²)', null],
        [
          'Run converging two pointers on the unsorted array, with a third pointer in between',
          'tp-unsorted',
          'Converging pointers rely on sorted order to know which side to move; on unsorted data they skip valid triples.',
        ],
        [
          'Sort, then binary search for the third value for every pair: O(n² log n), the best possible',
          'tp-no-discard',
          'Searching per pair ignores that sortedness lets the pointers rule candidates out for good, which gives O(n²).',
        ],
        [
          'Sort, then for each element move both inner pointers inward after every check: O(n)',
          'tp-move-both',
          'Moving both pointers can skip the pair you need; move only the one that fixes the sum. The outer loop still makes it O(n²).',
        ],
      ],
      explanation:
        'Sorting costs O(n log n). Then fix each element in turn and find a pair summing to its negative with converging pointers in O(n). n elements × O(n) = O(n²).',
      hints: ['Fix one element: what problem is left for the other two?', 'Two-sum on a sorted range takes linear time.'],
    },
  ],
  'sliding-window': [
    {
      level: 2,
      stem: 'Array [2, 1, 5, 1, 3, 2], k = 3. What is the maximum sum of any 3 consecutive elements?',
      answer: '9',
      acceptable: ['nine'],
      explanation: 'The window sums are 2+1+5 = 8, 1+5+1 = 7, 5+1+3 = 9 and 1+3+2 = 6. The maximum is 9.',
      hints: ['Start with the first window, then add the new element and subtract the one that leaves.', 'There are four windows of size 3.'],
    },
    {
      level: 3,
      stem: 'A fixed window of size k slides over an array of n numbers, updating its sum incrementally. What is the total time complexity? Answer in Big-O notation.',
      answer: 'O(n)',
      acceptable: ON,
      explanation: 'Each slide adds one element and subtracts one: O(1). There are about n slides, so the whole pass is O(n), independent of k.',
      hints: ['What does one slide cost if you don’t recompute the whole window?', 'How many slides are there?'],
    },
    {
      level: 3,
      stem: 'Smallest subarray with sum ≥ S, all numbers positive. The window’s sum has just reached S. What do you do next?',
      options: [
        ['Record the length, then shrink from the left while the sum stays ≥ S', null],
        [
          'Restart the window at the next index and recompute its sum',
          'sw-recompute',
          'Restarting throws work away; shrinking from the left updates the sum in O(1) per step.',
        ],
        [
          'Pick any elements, adjacent or not, that reach S with fewer items',
          'sw-noncontiguous',
          'A subarray is contiguous; skipping elements is a different problem, not a window.',
        ],
        [
          'Keep extending the right edge, since a longer window can only help',
          'sw-fit',
          'Growing the window only makes it longer; shorter valid windows come from shrinking on the left.',
        ],
      ],
      explanation:
        'Once the sum reaches S, a shorter valid window can only come from dropping elements on the left. Shrink while the sum stays ≥ S, recording the length each time, then grow the right edge again.',
      hints: ['Growing the right edge only makes the window longer.', 'Which edge can you move to get a shorter valid window?'],
    },
  ],
  'stacks-queues': [
    {
      level: 1,
      stem: 'You enqueue A, B and C into a queue (in that order), then dequeue twice. Which letter is dequeued second?',
      answer: 'B',
      explanation: 'A queue is first-in, first-out: the first dequeue returns A and the second returns B.',
      hints: ['Which letter went in first?', 'A queue serves items in arrival order.'],
    },
    {
      level: 2,
      stem: 'What does this code print?',
      code: 's = []\nfor x in [1, 2, 3, 4]:\n    s.append(x)\ns.pop()\ns.pop()\ns.append(9)\nprint(s)',
      answer: '[1, 2, 9]',
      explanation: 'After the loop s is [1, 2, 3, 4]. Each pop removes the last item (4, then 3), leaving [1, 2]; appending 9 gives [1, 2, 9].',
      hints: ['list.pop() with no argument removes the last element.', 'Track the list after each line.'],
    },
    {
      level: 2,
      stem: 'Which of these behaves like a queue (first in, first out)?',
      options: [
        ['A printer serving jobs in the order they were sent', null],
        ['A browser’s back button', 'sq-lifo-fifo', 'Back returns the most recently visited page first: last in, first out, a stack.'],
        ['An editor’s undo history', 'sq-lifo-fifo', 'Undo reverses the latest action first: last in, first out, a stack.'],
        ['A pile of plates, taking from the top', 'sq-lifo-fifo', 'The top plate is the last one added: that is a stack.'],
      ],
      explanation:
        'A print queue serves the oldest job first, so it is FIFO. Back buttons, undo and plate piles all serve the newest item first (LIFO, stacks).',
      hints: ['For each one, which item comes out first: the oldest or the newest?', 'FIFO serves the oldest first.'],
    },
  ],
  'binary-search': [
    {
      level: 2,
      stem: 'Binary search for 25 in the sorted array [3, 8, 12, 17, 21, 25, 30], with lo = 0, hi = 6 and mid = (lo + hi) // 2. How many mid checks does it take to find 25?',
      answer: '2',
      acceptable: ['two'],
      explanation: 'First mid = 3 (value 17); 25 is larger, so lo = 4. Then mid = 5 (value 25): found on the second check.',
      hints: ['Compute the first mid and compare its value with 25.', 'After the first check, which half remains?'],
    },
    {
      level: 3,
      stem: 'What does this code print?',
      code: 'def first_at_least(a, x):\n    lo, hi = 0, len(a)\n    while lo < hi:\n        mid = (lo + hi) // 2\n        if a[mid] < x:\n            lo = mid + 1\n        else:\n            hi = mid\n    return lo\n\nprint(first_at_least([1, 3, 3, 5, 8], 4))',
      answer: '3',
      acceptable: ['three'],
      explanation:
        'It returns the first index whose value is ≥ 4. lo, hi go (0, 5) → mid 2 (3 < 4) → (3, 5) → mid 4 (8 ≥ 4) → (3, 4) → mid 3 (5 ≥ 4) → (3, 3). It prints 3, the index of 5.',
      hints: ['The function finds the first position whose value is at least x.', 'Trace lo and hi until they are equal.'],
    },
    {
      level: 3,
      stem: 'Binary search with inclusive bounds lo = 0 and hi = n − 1. Which loop condition and updates fit together?',
      options: [
        ['while lo <= hi, then lo = mid + 1 or hi = mid − 1', null],
        [
          'while lo < hi, then lo = mid + 1 or hi = mid − 1',
          'bs-bounds',
          'With inclusive bounds, lo == hi is still a candidate; `<` stops before checking it.',
        ],
        [
          'while lo <= hi, then lo = mid or hi = mid',
          'bs-bounds',
          'Setting lo = mid can leave the range unchanged (when hi = lo + 1), so the loop never ends.',
        ],
        [
          'while lo <= hi, then lo = mid + 1 or hi = mid',
          'bs-bounds',
          'hi = mid keeps mid in range: when lo == hi == mid the range never shrinks, so the loop never ends.',
        ],
      ],
      explanation:
        'With inclusive bounds every index in [lo, hi] is a candidate, so the loop runs while the range is non-empty (lo <= hi), and each update must exclude mid (mid ± 1) to make progress.',
      hints: ['When lo == hi, is there still an element to check?', 'Each update must shrink the range.'],
    },
  ],
  recursion: [
    {
      level: 2,
      stem: 'What does this code print?',
      code: 'def f(n):\n    if n == 0:\n        return 0\n    return n + f(n - 1)\n\nprint(f(4))',
      answer: '10',
      acceptable: ['ten'],
      explanation: 'f(4) = 4 + f(3) = 4 + 3 + f(2) = … = 4 + 3 + 2 + 1 + 0 = 10.',
      hints: ['Expand f(4) one call at a time.', 'The base case f(0) returns 0.'],
    },
    {
      level: 3,
      stem: 'How many times is calls invoked in total when you run calls(3), counting the first call?',
      code: 'def calls(n):\n    if n <= 1:\n        return 1\n    return calls(n - 1) + calls(n - 1)',
      answer: '7',
      acceptable: ['seven'],
      explanation:
        'calls(3) makes two calls to calls(2), and each of those makes two calls to calls(1): 1 + 2 + 4 = 7. Two recursive calls per level double the work at each level.',
      hints: ['Draw the call tree, one level per value of n.', 'Each call above the base case makes two more.'],
    },
    {
      level: 3,
      stem: 'A recursive function makes one recursive call on half of its input and does O(1) other work. What is its time complexity?',
      options: [
        ['O(log n)', null],
        ['O(n)', 'rec-shrink-rate', 'The input halves on each call, so there are about log₂ n calls, not n.'],
        ['O(2ⁿ)', 'rec-branching', 'There is only one recursive call per level, so nothing branches.'],
        ['O(n log n)', 'rec-shrink-rate', 'Each call does O(1) work, and there are only about log n calls.'],
      ],
      explanation: 'Halving n repeatedly reaches 1 after about log₂ n calls, each doing O(1) work: O(log n) in total.',
      hints: ['How many times can you halve n before reaching 1?', 'Multiply the number of calls by the work per call.'],
    },
  ],
  'linked-lists': [
    {
      level: 1,
      stem: 'A singly linked list has n nodes and only a head pointer. How many nodes do you visit to reach the last node, counting the head and the last node? Answer in terms of n.',
      answer: 'n',
      acceptable: ['n nodes', 'all n'],
      explanation: 'With no tail pointer you follow next from the head through every node, visiting all n of them. This is why reaching the end is O(n).',
      hints: ['Can you jump to the last node directly?', 'Every node is visited on the way.'],
    },
    {
      level: 3,
      stem: 'What does this code print?',
      code: 'class Node:\n    def __init__(self, val, next=None):\n        self.val, self.next = val, next\n\nhead = Node(1, Node(2, Node(3)))\nprev, curr = None, head\nwhile curr:\n    nxt = curr.next\n    curr.next = prev\n    prev, curr = curr, nxt\nprint(prev.val)',
      answer: '3',
      acceptable: ['three'],
      explanation: 'The loop reverses the list 1 → 2 → 3. When it ends, prev points at the new head, the old last node, whose value is 3.',
      hints: ['What does the loop do to each next pointer?', 'After the loop, prev is the head of the reversed list.'],
    },
    {
      level: 2,
      stem: 'Which operation is O(1) on a singly linked list that has only a head pointer?',
      options: [
        ['Inserting a new node at the front', null],
        ['Reading the k-th element', 'll-random-access', 'There is no index arithmetic: you follow k links from the head, O(k).'],
        ['Appending a node at the end', 'll-random-access', 'Without a tail pointer you walk all n nodes to find the end.'],
        ['Finding the middle node', 'll-random-access', 'You still traverse about half the list (or the whole list once) to find it: O(n).'],
      ],
      explanation:
        'Inserting at the front only creates a node whose next is the old head and moves head to it: O(1). Everything that needs a position other than the head means walking the links.',
      hints: ['Which operation only touches the head?', 'Any other position needs a walk from the head.'],
    },
  ],
  trees: [
    {
      level: 2,
      stem: 'You insert 8, 3, 10, 1, 6 (in that order) into an empty binary search tree. List the values in pre-order, separated by spaces.',
      answer: '8 3 1 6 10',
      explanation:
        '8 is the root; 3 goes left and 10 right; 1 goes left of 3 and 6 right of 3. Pre-order visits node, then left subtree, then right: 8, 3, 1, 6, 10.',
      hints: ['Draw the tree first.', 'Pre-order: the node itself, then its left subtree, then its right.'],
    },
    {
      level: 3,
      stem: 'What is the height (edges on the longest root-to-leaf path) of a perfect binary tree with 15 nodes?',
      answer: '3',
      acceptable: ['three'],
      explanation:
        'A perfect binary tree has 1, 2, 4, 8 nodes on its levels: 15 nodes fill 4 levels, and the longest path from root to leaf crosses 3 edges. Height grows like log₂ n.',
      hints: ['How many nodes fit on each level?', 'Count edges, not levels.'],
    },
    {
      level: 3,
      stem: 'A balanced binary search tree holds n keys. What does one search cost, and why?',
      options: [
        ['O(log n): it follows one root-to-leaf path, and the height is about log₂ n', null],
        ['O(n): it may visit every node', 'tree-search-cost', 'A search follows a single path and never backtracks into other subtrees.'],
        ['O(n log n): it visits log n nodes on every level', 'tree-search-cost', 'It visits one node per level, not log n of them.'],
        [
          'O(h²) for height h: each level is compared with every level above it',
          'tree-search-cost',
          'Each step makes one comparison and moves down one level, so the cost is O(h), not O(h²).',
        ],
      ],
      explanation: 'Each comparison sends the search left or right, so it walks one path from the root. In a balanced tree that path has about log₂ n nodes.',
      hints: ['How many nodes does a search look at on each level?', 'How tall is a balanced tree with n nodes?'],
    },
  ],
  'bfs-dfs': [
    {
      level: 2,
      stem: 'An undirected graph has edges A–B, A–C, B–D, C–D and D–E. What is the fewest number of edges on a path from A to E?',
      answer: '3',
      acceptable: ['three', '3 edges'],
      explanation: 'BFS from A reaches B and C at distance 1, D at distance 2 and E at distance 3 (for example A–B–D–E).',
      hints: ['Group the nodes by distance from A.', 'BFS finds them level by level.'],
    },
    {
      level: 3,
      stem: 'BFS starts at A and visits neighbours in alphabetical order. Edges: A–B, A–C, B–D, C–E, D–F. In what order are the nodes visited? List the letters.',
      answer: 'A B C D E F',
      acceptable: ['ABCDEF', 'A-B-C-D-E-F'],
      explanation: 'BFS visits A, then its neighbours B and C, then the next level in queue order: D (from B), E (from C), then F (from D).',
      hints: ['BFS uses a queue: finish one level before the next.', 'B was queued before C, so B’s neighbours come before C’s.'],
    },
    {
      level: 3,
      stem: 'In a grid maze every move costs 1. Which algorithm finds the shortest path most simply?',
      options: [
        ['BFS from the start cell', null],
        [
          'Dijkstra’s algorithm: BFS can’t give shortest paths',
          'graph-needs-dijkstra',
          'With equal edge costs, BFS already reaches cells in order of distance; Dijkstra adds a priority queue for nothing.',
        ],
        ['DFS, keeping the first path it finds', 'graph-dfs-shortest', 'DFS dives down one path and may reach the goal by a long detour first.'],
        ['Bellman–Ford, to cope with the walls', 'graph-needs-dijkstra', 'Walls only remove edges; with equal costs, plain BFS is enough.'],
      ],
      explanation:
        'When every edge costs the same, BFS explores cells in order of their distance from the start, so the first time it reaches the goal is along a shortest path. O(V + E).',
      hints: ['Do the edges have different costs?', 'Which traversal explores in order of distance?'],
    },
  ],
  'dynamic-programming': [
    {
      level: 2,
      stem: 'Fibonacci with memoization: how many distinct subproblems, fib(0) through fib(n), does fib(n) solve? Answer in terms of n.',
      answer: 'n + 1',
      acceptable: ['n+1'],
      explanation:
        'Each of fib(0), fib(1), …, fib(n) is computed once and then reused from the memo: n + 1 subproblems, so the run is O(n) instead of exponential.',
      hints: ['Which values of k does fib(k) get called with?', 'With a memo, each one is computed only once.'],
    },
    {
      level: 3,
      stem: 'Coins {1, 5, 6, 9}, amount 11. What is the minimum number of coins?',
      answer: '2',
      acceptable: ['two', '2 coins'],
      explanation:
        'Greedy takes 9 + 1 + 1 (3 coins), but 5 + 6 = 11 uses 2. DP over amounts 0..11 finds it: best(11) = 1 + min(best(10), best(6), best(5), best(2)) = 1 + 1.',
      hints: ['Try combinations that don’t start with the largest coin.', 'Which two coins add up to 11?'],
    },
    {
      level: 3,
      stem: 'Longest increasing subsequence: dp[i] is the length of the longest increasing subsequence that ends at index i. What is the transition?',
      options: [
        ['dp[i] = 1 + max(dp[j]) over j < i with a[j] < a[i], or 1 if there is none', null],
        [
          'dp[i] = dp[i − 1] + 1 if a[i] > a[i − 1], otherwise 1',
          'dp-transition',
          'That only extends the subsequence ending right before i; the best predecessor can be any earlier, smaller element.',
        ],
        ['Take each element if it is larger than the last one taken', 'dp-greedy', 'Greedy can lock in an early large value and miss a longer subsequence.'],
        [
          'List every subsequence and keep the longest increasing one',
          'dp-brute-force',
          'That is O(2ⁿ); dp[i] builds the answer from smaller answers in O(n²).',
        ],
      ],
      explanation:
        'The subsequence ending at i continues the best one ending at some earlier j with a smaller value, so dp[i] = 1 + max over those j (or 1 alone). The answer is the maximum dp[i]. O(n²).',
      hints: ['What can come just before a[i] in an increasing subsequence?', 'Look at every earlier index, not only i − 1.'],
    },
  ],
};
