//! Edges run from prerequisite to consumer. Acyclic components can share
//! a snapshot. A cyclic component must be rediscovered after its first
//! (outermost) member moves. Its consumers cannot use this snapshot.
use std::collections::VecDeque;

/// Return the vertices that may be applied before the next analysis.
/// Vertex order is semantic preorder, including the order within a cycle.
pub(super) fn ready(edges: &[Vec<usize>]) -> Vec<bool> {
    let mut incoming = vec![0usize; edges.len()];
    for &target in edges.iter().flatten() {
        incoming[target] += 1;
    }
    let mut queue: VecDeque<_> = (0..edges.len()).filter(|&i| incoming[i] == 0).collect();
    let mut selected = vec![false; edges.len()];
    let mut remaining = edges.len();
    while let Some(vertex) = queue.pop_front() {
        selected[vertex] = true;
        remaining -= 1;
        for &target in &edges[vertex] {
            incoming[target] -= 1;
            if incoming[target] == 0 {
                queue.push_back(target);
            }
        }
    }
    if remaining == 0 {
        return selected;
    }

    // Iterative Kosaraju on the residual graph. Finishing order puts
    // prerequisites before dependents in the transposed traversal.
    let mut reverse = vec![Vec::new(); edges.len()];
    let mut seen = selected.clone();
    let mut finished = Vec::with_capacity(remaining);
    let mut stack = Vec::new();
    for root in 0..edges.len() {
        if seen[root] {
            continue;
        }
        seen[root] = true;
        stack.push((root, 0));
        while let Some((v, next)) = stack.last_mut() {
            if let Some(&to) = edges[*v].get(*next) {
                *next += 1;
                reverse[to].push(*v);
                if !seen[to] {
                    seen[to] = true;
                    stack.push((to, 0));
                }
            } else {
                finished.push(*v);
                stack.pop();
            }
        }
    }
    let mut component = vec![usize::MAX; edges.len()];
    for root in finished.into_iter().rev() {
        if component[root] != usize::MAX {
            continue;
        }
        let mut first = root;
        let mut blocked = false;
        component[root] = root;
        queue.push_back(root);
        while let Some(v) = queue.pop_front() {
            first = first.min(v);
            for &parent in &reverse[v] {
                if component[parent] == usize::MAX {
                    component[parent] = root;
                    queue.push_back(parent);
                } else if component[parent] != root {
                    // An incoming edge in the condensation graph crosses a
                    // mandatory refresh. Resume this group on the new tree.
                    blocked = true;
                }
            }
        }
        if !blocked {
            selected[first] = true;
        }
    }
    selected
}

#[cfg(test)]
mod tests {
    use super::ready;
    #[test]
    fn diamonds_and_independent_cycles() {
        // Diamond 0 -> {1,2} -> 3. Cycle 4 <-> 5 blocks 6 and 7.
        // Self-edge 8 is an independent serial root.
        assert_eq!(
            ready(&[
                vec![1, 2],
                vec![3],
                vec![3],
                vec![],
                vec![5],
                vec![4, 6],
                vec![7],
                vec![6],
                vec![8, 9],
                vec![]
            ]),
            [
                true, true, true, true, true, false, false, false, true, false
            ]
        );
    }

    #[test]
    fn cycles_do_not_recurse_on_the_call_stack() {
        let edges: Vec<_> = (0..20000).map(|i| vec![(i + 1) % 20000]).collect();
        let selected = ready(&edges);
        assert!(selected[0]);
        assert_eq!(selected.iter().filter(|&&v| v).count(), 1);
    }
}
