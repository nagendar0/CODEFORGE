export interface SnippetTemplate {
  id: string;
  title: string;
  category: 'Competitive' | 'Graphs' | 'Search & DP' | 'Starter';
  languageId: string;
  description: string;
  tags: string[];
  code: string;
  stdin: string;
  expectedOutput: string;
}

export const SNIPPET_TEMPLATES: SnippetTemplate[] = [
  {
    id: 'tpl-cpp-prefix-sums',
    title: 'Prefix Sums & Range Queries (C++)',
    category: 'Search & DP',
    languageId: 'cpp',
    description: 'Builds a 1D prefix-sum array to answer O(1) range sum queries offline.',
    tags: ['cpp', 'prefix-sum', 'arrays'],
    code: `#include <iostream>
using namespace std;

int main() {
    int n, q;
    if (!(cin >> n >> q)) return 0;

    int a[1005], pref[1005];
    pref[0] = 0;
    for (int i = 0; i < n; i++) {
        cin >> a[i];
        pref[i + 1] = pref[i] + a[i];
    }

    for (int i = 0; i < q; i++) {
        int l, r;
        cin >> l >> r;
        cout << (pref[r + 1] - pref[l]) << "\\n";
    }
    return 0;
}
`,
    stdin: '5 3\n2 4 1 7 3\n0 2\n1 4\n2 2\n',
    expectedOutput: '7\n15\n1',
  },
  {
    id: 'tpl-cpp-binary-search',
    title: 'Binary Search Lower Bound (C++)',
    category: 'Search & DP',
    languageId: 'cpp',
    description: 'Iterative binary search helper with step-debuggable pointers and index trace.',
    tags: ['cpp', 'binary-search', 'two-pointers'],
    code: `#include <iostream>
using namespace std;

int lowerBoundIdx(int arr[], int n, int target) {
    int lo = 0, hi = n;
    while (lo < hi) {
        int mid = lo + (hi - lo) / 2;
        if (arr[mid] < target) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    return lo;
}

int main() {
    int n, target;
    cin >> n >> target;
    int arr[1005];
    for (int i = 0; i < n; i++) cin >> arr[i];

    int idx = lowerBoundIdx(arr, n, target);
    cout << "lower_bound=" << idx << "\\n";
    return 0;
}
`,
    stdin: '6 8\n1 3 5 8 10 14\n',
    expectedOutput: 'lower_bound=3',
  },
  {
    id: 'tpl-cpp-dp-coin-change',
    title: 'Bottom-Up Coin Change DP (C++)',
    category: 'Search & DP',
    languageId: 'cpp',
    description: 'Computes minimum coins needed to make amount using 1D dynamic programming.',
    tags: ['cpp', 'dp', 'greedy'],
    code: `#include <iostream>
using namespace std;

int main() {
    int m, amount;
    cin >> m >> amount;
    int coins[55];
    for (int i = 0; i < m; i++) cin >> coins[i];

    int INF = 1000000;
    int dp[1005];
    for (int i = 0; i <= amount; i++) dp[i] = INF;
    dp[0] = 0;

    for (int s = 1; s <= amount; s++) {
        for (int j = 0; j < m; j++) {
            if (coins[j] <= s && dp[s - coins[j]] + 1 < dp[s]) {
                dp[s] = dp[s - coins[j]] + 1;
            }
        }
    }

    cout << (dp[amount] >= INF ? -1 : dp[amount]) << "\\n";
    return 0;
}
`,
    stdin: '3 11\n1 2 5\n',
    expectedOutput: '3',
  },
  {
    id: 'tpl-cpp-native-fast-io',
    title: 'Competitive C++20 Fast I/O & STL',
    category: 'Competitive',
    languageId: 'cpp',
    description: 'Full C++20 competitive template using std::vector and fast I/O (native g++/clang++).',
    tags: ['cpp', 'competitive', 'stl', 'fast-io'],
    code: `#include <bits/stdc++.h>
using namespace std;

void solve() {
    int n;
    if (!(cin >> n)) return;
    vector<long long> a(n);
    for (int i = 0; i < n; i++) cin >> a[i];
    sort(a.begin(), a.end());
    long long total = accumulate(a.begin(), a.end(), 0LL);
    cout << "min=" << a.front() << " max=" << a.back() << " sum=" << total << "\\n";
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int t = 1;
    if (cin >> t) {
        while (t--) solve();
    }
    return 0;
}
`,
    stdin: '2\n4\n5 1 9 3\n3\n10 20 5\n',
    expectedOutput: 'min=1 max=9 sum=18\nmin=5 max=20 sum=35',
  },
  {
    id: 'tpl-py-binary-search',
    title: 'Binary Search & Two Pointers (Python)',
    category: 'Search & DP',
    languageId: 'python',
    description: 'Clean binary search helper — step-debuggable offline with live locals & call stack.',
    tags: ['python', 'binary-search', 'algorithms'],
    code: `import sys

def binary_search(nums, target):
    lo, hi = 0, len(nums) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if nums[mid] == target:
            return mid
        if nums[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

tokens = sys.stdin.read().split()
n = int(tokens[0])
target = int(tokens[1])
arr = [int(x) for x in tokens[2:2 + n]]
print(binary_search(arr, target))
`,
    stdin: '5 9\n1 4 7 9 15\n',
    expectedOutput: '3',
  },
  {
    id: 'tpl-py-bfs-grid',
    title: 'BFS Shortest Path on Graph (Python)',
    category: 'Graphs',
    languageId: 'python',
    description: 'Unweighted shortest distance from node 0 using breadth-first search.',
    tags: ['python', 'bfs', 'graphs'],
    code: `import sys

def bfs_distances(n, adj, start=0):
    dist = [-1] * n
    dist[start] = 0
    queue = [start]
    head = 0
    while head < len(queue):
        u = queue[head]
        head += 1
        for v in adj[u]:
            if dist[v] == -1:
                dist[v] = dist[u] + 1
                queue.append(v)
    return dist

data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
adj = [[] for _ in range(n)]
idx = 2
for _ in range(m):
    u, v = data[idx], data[idx + 1]
    idx += 2
    adj[u].append(v)
    adj[v].append(u)

print(" ".join(map(str, bfs_distances(n, adj, 0))))
`,
    stdin: '5 4\n0 1\n0 2\n1 3\n3 4\n',
    expectedOutput: '0 1 1 2 3',
  },
  {
    id: 'tpl-py-dijkstra',
    title: 'Dijkstra Shortest Path (Python)',
    category: 'Graphs',
    languageId: 'python',
    description: 'Weighted single-source shortest paths using priority queue (heapq).',
    tags: ['python', 'dijkstra', 'graphs', 'shortest-path'],
    code: `import heapq
import sys

def dijkstra(n, adj, start=0):
    INF = 10**18
    dist = [INF] * n
    dist[start] = 0
    pq = [(0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]:
            continue
        for v, w in adj[u]:
            nd = d + w
            if nd < dist[v]:
                dist[v] = nd
                heapq.heappush(pq, (nd, v))
    return dist

data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
adj = [[] for _ in range(n)]
idx = 2
for _ in range(m):
    u, v, w = data[idx], data[idx + 1], data[idx + 2]
    idx += 3
    adj[u].append((v, w))

res = dijkstra(n, adj, 0)
print(" ".join(str(x if x < 10**17 else -1) for x in res))
`,
    stdin: '4 4\n0 1 4\n0 2 1\n2 1 2\n1 3 1\n',
    expectedOutput: '0 3 1 4',
  },
  {
    id: 'tpl-py-dsu',
    title: 'Disjoint Set Union / Union-Find (Python)',
    category: 'Graphs',
    languageId: 'python',
    description: 'Union-Find with path compression and component count tracking.',
    tags: ['python', 'dsu', 'union-find', 'graphs'],
    code: `import sys

class DSU:
    def __init__(self, n):
        self.parent = list(range(n))
        self.size = [1] * n
        self.components = n

    def find(self, x):
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return False
        if self.size[ra] < self.size[rb]:
            ra, rb = rb, ra
        self.parent[rb] = ra
        self.size[ra] += self.size[rb]
        self.components -= 1
        return True

data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
dsu = DSU(n)
idx = 2
for _ in range(m):
    dsu.union(data[idx], data[idx + 1])
    idx += 2

print(f"components={dsu.components}")
`,
    stdin: '6 3\n0 1\n1 2\n4 5\n',
    expectedOutput: 'components=3',
  },
  {
    id: 'tpl-c-pointers-swap',
    title: 'Pointers & Array Traversal (C)',
    category: 'Starter',
    languageId: 'c',
    description: 'Demonstrates pointers, swap by address, and array elements in Debugger Memory View.',
    tags: ['c', 'pointers', 'arrays', 'debug'],
    code: `#include <stdio.h>

void swapInts(int *a, int *b) {
    int tmp = *a;
    *a = *b;
    *b = tmp;
}

int main(void) {
    int nums[4] = {10, 25, 40, 55};
    int *left = &nums[0];
    int *right = &nums[3];
    swapInts(left, right);
    printf("%d %d %d %d\\n", nums[0], nums[1], nums[2], nums[3]);
    return 0;
}
`,
    stdin: '',
    expectedOutput: '55 25 40 10',
  },
];
