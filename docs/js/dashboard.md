![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# DashboardCtrl

The `DashboardCtrl` (`wx-webapp-dashboard`) arranges widgets into independent vertical columns (lanes). Each column has a title, a size and an optional accent color; each widget is a card with a title, an optional color and type-specific content. The REST-backed controller loads the board from a `GET`, and persists every structural change (column add / rename / reorder / resize / recolor / delete and widget add / move / reconfigure / delete) back to the endpoint.

```
┌───────────────────────────────────────────────── ⋮ (board menu) ┐
│  ● Locations        │  ● Inventory      │  ● Crew           ⋮   │
│  ┌───────────── ⋮ ┐  │  ┌──────────── ⋮ ┐ │  ┌──────────── ⋮ ┐   │
│  │⠿ Scumm Bar    │  │  │⠿ Inventory   │ │  │⠿ Velocity     │    │
│  │ …content…     │  │  │ …content…    │ │  │ …chart…       │    │
│  └───────────────┘  │  └──────────────┘ │  └───────────────┘    │
└─────────────────────────────────────────────────────────────────┘
   ● = column color   ⠿ = move handle   ⋮ = "…" menu (hover)
```

The move handles and the per-column / per-widget "…" menus reveal on hover; an open menu keeps its trigger visible. The board "…" menu (top right) stays visible as the entry point for adding columns and items.

## Declarative Configuration

The controller bootstraps from a host element carrying the `wx-webapp-dashboard` CSS class. The data endpoint is authored in C# through a `wx-service` island named `data` (or a bound ViewState resource, see below); the client resolves it, loads the board and rewrites the host.

### Container Element Attributes

| Attribute                    | Enables                                                                                     |
|------------------------------|---------------------------------------------------------------------------------------------|
| `data-editable-column`       | The column "…" menu entries **Rename**, **Equal column widths** and **Color**, and the width dividers between the columns. |
| `data-movable-column`        | The ⠿ move handle and drag-and-drop column reordering (with before/after drop indicators).  |
| `data-deletable-column`      | The column "…" menu entry **Delete**.                                                       |
| `data-addable-column`        | The board "…" menu entry **New column**.                                                    |
| `data-addable-widget`        | The board "…" menu **Add item** section, populated from the server's `availableWidgets`.    |
| `data-configurable-widget`   | The **Settings** entry in each widget's "…" menu (always name + color, plus type fields).    |
| `data-menu-target`           | Places the board "…" menu into that target (`slot:tab-toolbar`, the header of the enclosing tab) instead of a row above the columns; it is shown while the board is. Without a target, or when it does not exist, the menu keeps its row. Server side: `ControlDataDashboard.MenuTarget`. |

Each attribute is emitted only when its `ControlDataDashboard` flag is set, so a read-only board carries none of them and offers no affordances.

## Menus

- **Board "…" menu** — adds a **New column** (`data-addable-column`) and lists the **addable items** the server declares in `availableWidgets` (`data-addable-widget`). Only server-declared widget types can be placed on the board.
- **Column "…" menu** — **Rename** (inline edit), **Equal column widths**, **Color** (drill-down palette + None), **Delete**. Delete asks first through the framework confirmation dialog (`webexpress.webui.ModalConfirm`, the same one the tabs use), naming the column and its widgets; the column is only removed and persisted once confirmed.
- **Widget "…" menu** — **Settings** (`data-configurable-widget`) and **Remove** (when the widget is removable). Remove asks first through the same confirmation dialog, naming the widget.

## Column Widths

A column width is a **weight** (`fr`): the columns share the row among themselves, so the board always fills it exactly, however many columns there are and whatever widths are set. Percentages could not guarantee that, since each column claimed its share regardless of the others.

- **Divider** (`data-editable-column`) — between every two columns. Dragging it moves width from one of the two to the other only, so the other columns keep their widths. A column cannot be dragged narrower than 160 px. The divider is a focusable `role="separator"`: the arrow keys move it in steps of a twentieth of the pair, and a double click splits the pair evenly. The width is persisted once the pointer is released.
- **Equal column widths** (column "…" menu) — sets every column to `1fr`.
- **New column** — gets the width of an average column; the existing columns keep their proportions.

Sizes the server sends as percentages, `*` or `auto` are converted in proportion: a board that fitted keeps its look, an overfull one (e.g. three columns at `75%`) is scaled down until it fits. The first change made through the board stores every column as `fr`.

While a column is dragged by its grip, the header under the pointer shows an insertion indicator on the edge where the column would land (`wx-board-col-drop-before` / `wx-board-col-drop-after`) and the dragged header dims (`wx-board-col-dragging`); after the drop the header at the new position briefly flashes (`wx-board-col-moved`, respecting `prefers-reduced-motion`) — the same feedback as the kanban.

## Badges

A column header and a widget header each render an optional trailing badge (`wx-board-col-badge`, `wx-dashboard-widget-badge`) — for example the widget count on a column or an item count on a widget. The badge text comes from `badge`; its color from `badgeColor` (a system color css class) or `badgeStyle` (an inline user color), like the tab header badge. On the server `RestApiDashboardColumn` and `RestApiDashboardWidget` each carry a `Badge` plus a typed `BadgeColor` (`PropertyColorBackgroundBadge`) that collapses into `badgeColor` / `badgeStyle` at serialization time.

## Widget Settings

The settings dialog always carries **Name** (the widget title) and **Color** (the card accent, edited with the framework color control — the same one `ControlFormItemInputColor` renders). A widget contributes type-specific fields by declaring a `settings` schema on its registration; each field is written back into the widget's `params`.

```javascript
webexpress.webui.DashboardWidgets.register("widget_scrum_velocity", {
    title: webexpress.webui.I18N.translate("webexpress.webapp:dashboard.widget.scrum_velocity.title"),
    icon: "chart-column",
    // configurable: true (default) — set false to hide the Settings entry for this type
    // removable:    true (default) — set false to hide the Delete entry for this type
    settings: [
        { key: "maxSprints", label: "Number of sprints", type: "number", min: 1, max: 20, default: "6" }
    ],
    render: function (container, data) {
        // data.params carries the persisted settings (name is data.title / data.color)
    }
});
```

Supported field `type`s: `text`, `number` (`min` / `max` / `step`), `select` (`options: [{ value, label }]`), `checkbox`, `color`. Values round-trip as strings in `params`.

## REST Contract

| Method | URL      | Body                              | Response                              | Purpose                          |
|--------|----------|-----------------------------------|---------------------------------------|----------------------------------|
| `GET`  | `{data}` | —                                 | `{ title, columns[], availableWidgets[] }` | Initial load and refresh.  |
| `PUT`  | `{data}` | Column or board change (see below)| `{ success: true }`                   | Persist a structural change.     |

### GET response

```json
{
    "title": "Dashboard",
    "columns": [
        {
            "id": "info", "label": "Locations", "size": "33%", "color": "#0d6efd", "badge": "2", "badgeColor": "text-bg-secondary",
            "widgets": [
                { "id": "widget_info", "instanceId": "3f9c…", "title": "Scumm Bar", "color": "brown", "badge": "New", "badgeColor": "text-bg-success", "params": { "title": "Scumm Bar", "desc": "…" } }
            ]
        }
    ],
    "availableWidgets": [
        { "id": "widget_scrum_velocity", "title": "Velocity", "icon": "chart-column", "description": "Sprint velocity chart" }
    ]
}
```

`availableWidgets` is **server-owned**: only the listed widget type ids may be added. Each entry's `title` / `icon` / `description` override the client widget registry for the add-menu display; when omitted the registry default (and its i18n title) is used. The client still resolves the render function from its registry by `id`.

`id` names the widget type, `instanceId` the one widget on the board. Hand out an `instanceId` and store the one the board update sends back: it keeps a widget recognisable across reloads, so a delete confirmation or settings dialog still open during a refresh acts on the right widget. Without it the client makes up a new id on every load, and such a dialog then does nothing.

A widget may carry `"movable": false` and `"closeable": false`; both default to `true`, so a widget the server leaves untouched can be moved and removed.

The `PUT`s run one after the other in the order of the changes, since each one carries a full snapshot. A refused `PUT` is reported through the `ErrorChannel`, and the stored board is loaded again. A refresh that arrives while a `PUT` is in flight waits until the queue is through.

### PUT — column change

Rename, reorder, resize, recolor, add or delete a column. The full ordered column list is sent; an absent column is deleted, an unknown id is created.

```json
{
    "action": "columns",
    "columns": [
        { "id": "info", "title": "Locations", "size": "1fr", "color": "#0d6efd" },
        { "id": "crew", "title": "Crew", "size": "1fr", "color": null }
    ]
}
```

### PUT — widget change

Add, delete, reorder or reconfigure a widget. The full **board** (columns with their widgets, including the per-widget name, color and params) is sent, so widget settings survive the round trip. `action` is one of `add`, `remove`, `reorder`, `settings`. A legacy `layout` array (widget ids per column) is also included for back-compat.

```json
{
    "action": "settings",
    "board": [
        {
            "id": "crew", "title": "Crew", "size": "1fr", "color": "#fd7e14",
            "widgets": [
                { "id": "widget_scrum_velocity", "instanceId": "3f9c…", "title": "Crew Velocity", "color": "#20c997", "params": { "maxSprints": "8" } }
            ]
        }
    ]
}
```

## C# Authoring

The control declares its capabilities through flags and binds its endpoint with the fluent data surface. The endpoint derives from `RestApiDashboard`.

```csharp
new ControlDataDashboard("board")
{
    EditableColumn     = _ => true,
    MovableColumn      = _ => true,
    DeletableColumn    = _ => true,
    AddableColumn      = _ => true,
    AddableWidget      = _ => true,
    ConfigurableWidget = _ => true
}
    .DataService<MyDashboardApi>(svc => svc.Method(HttpMethod.Get).UpdateMethod(HttpMethod.Put));
```

The endpoint overrides the retrieve and update hooks:

```csharp
public sealed class MyDashboardApi : RestApiDashboard
{
    // GET → columns (with their widgets)
    protected override IEnumerable<RestApiDashboardColumn> RetrieveColumns(IRequest request) => _columns;

    // GET → the widget types the board may add (server owns the set)
    protected override IEnumerable<RestApiDashboardAvailableWidget> RetrieveAvailableWidgets(IRequest request) =>
    [
        new() { Id = "widget_scrum_velocity", Title = "Velocity", Icon = "chart-column", Description = "…" }
    ];

    // PUT action:"columns" → reconcile the column list (add / rename / reorder / recolor / delete)
    protected override void UpdateColumns(RestApiDashboardLayout layout, IRequest request) { /* … */ }

    // PUT with a board → rebuild the columns and their widgets (add / delete / settings)
    protected override void UpdateBoard(IEnumerable<RestApiDashboardBoardColumn> board, IRequest request) { /* … */ }
}
```

A widget whose concrete C# type is not known ahead of time (anything a user adds through the add menu) is stored with `RestApiDashboardWidgetGeneric`, which carries the client type id and a pass-through `params` dictionary.

## Filling the pane

Growing with its longest column is right for a board among other blocks on a page. Where the board *is* the view, it is wrong: inside an application shell the page does not scroll, the panes do, and a growing board takes the "…" menu above the columns out of view with the page — the way to add a column or a widget leaves the screen. `Fill` takes the height from the host instead — on `ControlDashboard` as on `ControlDataDashboard`:

```csharp
new ControlDataDashboard("board")
{
    Fill = _ => true
};
```

The host is marked `wx-fill`, and a flex column host then drives the board: the columns scroll together below a menu bar that stays. In a `WebExpress.WebApp` shell the content panel becomes a flex column on its own as soon as a filling control is on the page, so `Fill` is all a page there has to set; elsewhere, make the host a flex column with `min-height: 0`. A host that hands nothing down leaves the board at `--wx-dashboard-height` (default `70vh`), **never at its content height** — the columns only scroll while the board is bounded. `max-height: 100%` keeps it inside a host that does have an extent.

## Search and quickbar

A board follows a search box and a quickbar the way a table does: `Bind` takes a `BindSearch` naming the search box and a `BindQuickbar` (on `ControlDashboard` as on `ControlDataDashboard`). The search term and the active filters reach the widgets whose type is registered as `queryable` (see the widget definition in the [WebUI reference](../../../WebExpress.WebUI/docs/js/webexpress.webui.md)), which draw themselves again with the new query; when the definition of an active filter changes, the quickbar bind tells the board the same selection again.

```csharp
new ControlDataDashboard("board")
{
    Fill = _ => true,
    Bind = _ => new Binding()
        .Add(new BindSearch() { Source = "board-search" })
        .Add(new BindQuickbar())
}
    .DataService<MyDashboardApi>(svc => svc.Method(HttpMethod.Get).UpdateMethod(HttpMethod.Put));
```

The board marks itself `wx-dashboard-queryable` while it holds a queryable widget; a page shows its search box and quickbar only then by a rule on their common host. The quickbar bind leaves a board bound to a ViewState resource alone, since the shared state owns the selection there; a board whose widgets follow a quickbar is therefore bound standalone.

## ViewState Binding

`ControlDataDashboard` is **ViewState-capable**. Bound to a resource of an enclosing `ControlViewState` with `.Resource<TResource>()`, the board becomes a slice of that ViewState's shared state: the control emits only the `data-wx-resource` binding, the ViewState owns the central load, and the control re-renders when the ViewState re-queries the resource. Layout changes still persist through the ViewState's update service. Left unbound, the control owns its own `wx-service` island and loads itself.
