# diff-speed entry

A faster drop-in for makefun-diff 1.0.0: solve.js exports run(input), which
returns make.fun's own patch of { old, new } exactly as the reference does,
computed with an integer-token Myers search and a backtrack that replays the
reference's tie-break. main.ts is the harness driver (cases.json in,
answers.json out). Pure Node.js built-ins.
