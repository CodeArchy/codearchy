# How the Map decides what to draw

Each line on the Map is a dependency: the part an arrow starts from uses the part it points to. The Map doesn't draw
every dependency it knows about. On a real codebase, that would be a tangle where nothing can be read. Instead it
follows three rules, and you can always see the rest.

## 1. A line a longer path already shows is left out

If `api` uses `service` and `service` uses `db`, a direct line from `api` to `db` adds nothing you can't already
read by following the arrows, so it isn't drawn:

```text
  What the code has                    What the Map draws

  api ───▶ service ───▶ db             api ───▶ service ───▶ db
   │                    ▲
   └────────────────────┘
```

Nothing is lost. Whenever one part depends on another, directly or not, you can still follow the arrows from one
to the other. When either of two lines could go, the one with fewer imports behind it is the one left out. A cycle
is still drawn as a cycle; only the shortcuts across it go.

## 2. On a dense view, the heaviest lines are drawn

If a view still has more than 60 lines after rule 1, the Map draws the 60 heaviest: the ones with the most imports
behind them. A line's thickness shows its weight too.

## 3. A selected part always shows all of its own lines

Click a part and every line into or out of it is drawn, including the ones rules 1 and 2 left out, coloured by
direction (uses / used by). In focus mode (`F`), its neighbours' lines are drawn too. Selecting never moves anything.

## Seeing everything

When lines are left out, the toolbar says so, for example **21 of 43 dependencies drawn · show all**. **show all**
draws every line and lays the Map out again for them; **show fewer** goes back. The Map remembers the choice for
each workspace.

To see every dependency at once, as a grid, switch the view to **Matrix**.

## What a line stands for

- **Between parts, not files.** A line between two collapsed parts stands for all the imports between everything
  inside them. Click it to see the imports behind it; expand either part to see which files they come from.
- **Dotted lines** are implicit dependencies: a file using another in the same package or namespace, which needs no
  import (Go, Java, Kotlin, C#, PHP). A line is dotted only when every dependency behind it is like that.
- **Outside the view.** When you open a part on its own, its dependencies on parts outside it end at a node
  standing for that outside part.
- **Cycles.** The Health lens marks lines that are part of a dependency cycle.

## How the lines are routed

The layout runs left to right in layers, so a part usually sits to the left of what it uses (a cycle is the
exception). The lines it draws by default run at right angles, around the cards and in their own lanes, so they don't
cut through a card or pile on top of each other. The extra lines a selection adds aren't part of the layout (that's
why selecting never moves anything), so they take a simpler right-angle path that may cross a card. Positions are
cached per view, so going back to a view puts every part where it was.

## In the code

For contributors: the rules are `reduceEdges` and `visibleEdges` in
[`packages/ui/src/model.ts`](../../packages/ui/src/model.ts) (the limit is `DEFAULT_EDGE_LIMIT`), and the layout and
routing (ELK, layered and orthogonal) are in [`packages/ui/src/layout.ts`](../../packages/ui/src/layout.ts).
