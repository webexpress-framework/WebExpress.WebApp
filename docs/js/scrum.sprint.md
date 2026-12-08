![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# ScrumSprintCtrl

The `ScrumSprintCtrl` component shows the active sprint at a glance: its name, goal and dates, the progress of the committed points, the capacity it uses and a burndown chart. It is drawn without a frame, so it reads as the head of the scrum view rather than as a card of its own.

```
   open                  
   ┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
   │ ACTIVE SPRINT              PROGRESS          CAPACITY          BURNDOWN                                               [v] │
   │ Sprint 24  Day 7/14        18 / 47 pts       47 / 60 pts       ╲__                                                        │
   │ 🎯 Customer portal MVP     ████░░░░░░        ███████░░░          ╲_╲                                                      │
   │ [2026-04-29] [→ …] [7 d]   38% completed     13 pts free       Trend: on track                                            │
   │ [ SectionScrumSprint ]                                                                                                    │
   └───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

   folded
   ┌───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
   │ Sprint 24 Day 7/14  [7 days left]  PROGRESS 18/47 ███░  CAPACITY 47/60 ███░  Trend: on track   [ SectionScrumSprint ] [<] │
   └───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Folding

The chevron at the top right folds the overview into one line that keeps the figures at a glance (name, day, days left, progress, capacity, trend; the goal and the full captions become tooltips) and opens it again. The choice is remembered in the browser (`localStorage`, key `webexpress.webapp.scrum.sprint.collapsed`, or the key named by `data-persist-key`) and announced through `CHANGE_VISIBILITY_EVENT`. The chevron points left when the overview is folded and down when it is open. The button exposes its state through `aria-expanded` and labels the next action with `scrum.sprint.collapse` or `scrum.sprint.expand`. Programmatically: `ctrl.collapsed = true`.

Overviews without a key of their own share `webexpress.webapp.scrum.sprint.collapsed`, so a reader who folded one finds every overview folded on the next page. An overview whose state should be its own - a second sprint on a dashboard, say - names a key through `PersistKey`, which `ControlDataScrumSprint` writes as `data-persist-key`:

```csharp
new ControlDataScrumSprint("nextSprint")
{
    PersistKey = _ => "dashboard.sprint.next"
}
    .DataService<RestApiScrumSprint>();
```

## Unit

The sprint counts in story points or in items. `RestApiScrumSprint` answers `unit`: `points` when at least one item of the sprint carries an estimate (`RestApiScrumItem.Points` is not `null`), else `items`, in which case every item weighs one and `committedPoints`, `completedPoints` and `capacity` are numbers of items (`RestApiScrumEstimate.UnitOf`, `Weight`). The overview labels its figures, the burndown axis and the tooltips with that unit; an answer without `unit` counts in points. The backlog follows the same rule per section: a section none of whose items carries an estimate shows no points, and an item without an estimate shows neither a badge nor an estimate input in its dialog (`Points` stays `null`, it never turns into `0`).

## Loading

While the sprint loads, the overview shows placeholder bars in the shape of the figures to come, like the preview rows of a table (`placeholder` within `placeholder-glow`), open or folded; the host carries `aria-busy` and a visually hidden status announces the load. A quiet reload after a board or backlog stored a change keeps the figures shown.

## Open Area

The overview offers an open area at the end of its header, at the end of the folded line and beside a failure or the absence of a sprint. The server fills it from the sections `SectionScrumSprintPreferences`, `SectionScrumSprintPrimary` and `SectionScrumSprintSecondary`, in that order, followed by the controls added to `ControlDataScrumSprint` itself (`Add(...)`); all of them are rendered into `.wx-scrum-sprint-content`, which the client moves into the area once. The area travels with every render, so the controls in it stay live and show open and folded alike.

The sections resolve against the runtime type of the control, which is a scope (`IScope`): a fragment aims at one overview by scoping itself to its type, typically the fragment class that derives from `FragmentControlDataScrumSprint`:

```csharp
[Section<SectionScrumSprintPrimary>]
[Scope<MySprintFragment>]
public sealed class MySprintTeamFragment : FragmentControlDataScrumTeam
{
    ...
}
```

The area takes no room while it holds nothing that is shown, and clicks inside it do not select the sprint. It is also the slot `scrum-sprint` (see the WebUI `Slot`) for nodes a control contributes in the browser.

## Events

- `DATA_REQUESTED_EVENT`, `DATA_ARRIVED_EVENT`, `UPDATED_EVENT`
- `SELECT_EVENT` when the overview is clicked outside its buttons and its open area
- `CHANGE_VISIBILITY_EVENT` with `{ collapsed }` when it is folded or opened
