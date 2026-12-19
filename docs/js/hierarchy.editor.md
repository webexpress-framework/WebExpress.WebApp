![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# HierarchyEditorCtrl

The `HierarchyEditorCtrl` component (`wx-webapp-hierarchy-editor`, C#: `ControlDataHierarchyEditor`) reorganizes a hierarchy over a REST endpoint. The data tree ([TreeCtrl](tree.md)) is made for navigating: it moves one node at a time by drag and drop, which stops working once a level holds hundreds of nodes or the new parent lies far away. The editor is made for moving nodes around. Every level is read in pages, a search finds nodes on every level and shows where each one lies, and nodes move one at a time or many at once, either by drag and drop or by choosing the new parent in a picker. Every refused node is reported with its reason.

```
   ┌──────────────────────────────────────────────────────────────┐
   │ Search ...                            132 at the top level   │
   │ ┌──────────────────────────────────────────────────────────┐ │
   │ │ ▾ ☐ Handbook                                   [3]  ⇄ ↗  │ │
   │ │     ▸ ☑ Installation                          [12]       │ │
   │ │       ☑ Configuration   Current                          │ │
   │ │ ▸ ☐ Release Notes                              [40]      │ │
   │ │   Show more (128 remaining)                              │ │
   │ └──────────────────────────────────────────────────────────┘ │
   │ 2 ticked     [⇄ Move to ...] [↰ Move to top level] Clear     │
   └──────────────────────────────────────────────────────────────┘
```

## Declarative Configuration

The editor is configured through `data-` attributes on the host element. The endpoint is bound through a `wx-service` island, which `ControlDataHierarchyEditor` emits from `.DataService<TEndpoint>()`.

| Attribute        | Description                                                                                                   | Example
|------------------|---------------------------------------------------------------------------------------------------------------|-------------------------
| `data-selected`  | The id of the node the editor opens on: its path is opened and the node is marked as the current one.         | `data-selected="configuration"`
| `data-movable`   | `false` turns the editor into a paged, searchable view without drag, move buttons or bar. Movable by default. | `data-movable="false"`
| `data-page-size` | The number of nodes asked for per page; the endpoint bounds it. Default 50.                                   | `data-page-size="100"`

The endpoint derives from `RestApiHierarchyEditor<TIndexItem>`, which speaks the following protocol:

| Request                                               | Answer
|-------------------------------------------------------|---------------------------------------------------------------------------
| `GET ?parent=<id>&offset=&limit=`                     | A page of a level, `{ items, total, offset }`; without `parent` the top level. An unknown parent is answered with 404.
| `GET ?q=<text>&offset=&limit=`                        | A page of the matches of every level; each match carries its `path`, the ancestors from the top level down.
| `GET ?reveal=<id>&limit=`                             | `{ path, levels }`: the ids from the top level down to the node, and the first page of every level the path passes, by parent id (`""` for the top level). A member of the path that lies beyond the first page is added to its level.
| `PUT { nodes: [{ id, expectedParent }], parent }`     | Moves the nodes below `parent` (`null`: to the top level), each on its own, and answers `{ moved: [{ id, label }], refused: [{ id, label, error }] }`. A malformed body, an empty one or an unknown parent is answered with 400.

A node is `{ id, label, description, icon, uri, parent, children, droppable, movable, path }`. Unlike the node of the tree, it carries the number of its children, so the editor shows how much lies below a node before it is opened. It also carries its parent: a move states the parent each node was seen below (`expectedParent`, `""` for the top level), so a node that someone else moved in the meantime is refused instead of being taken from a place the user never saw it in. `icon` holds either the css classes of an icon or the address of a picture.

The base keeps the rules every hierarchy shares:

- a node is never placed into its own subtree; a parent whose path cannot be followed to the top level - deeper than `MaxDepth`, or through a node hidden from the caller - takes no nodes, since the part not seen may hold the moved node;
- a node with `movable: false` stays where it is;
- a parent with `droppable: false` takes no children;
- a node whose parent changed is refused;
- in a move of several nodes, a node below another node of the move is not moved on its own but stays below it, and a node whose own path cannot be followed to the top level is refused, since it may lie below another node of the move;
- a node that already stands below the parent counts as moved, without calling the hook.

The new parent is read, and its path walked, within the scope of `BeginMove`, so a store that locks there checks it as it stands when the nodes are moved.

The base moves every node it is sent, each below the new parent, except a node below another node of the same move. The editor sends only the topmost ticked nodes as far as it can tell; the endpoint checks the same, since a path cut short at `MaxDepth` or at a hidden node tells the editor no more than it tells the endpoint. It keeps the parent and whole path of every ticked node - from the path of a match, or put together from the loaded levels - so a ticked node is still known as a descendant once the search ended or the levels above it were read again without it. After a move, the moved nodes and the ticked nodes below them are no longer ticked; a ticked node below a refused node stays ticked, since it stayed in place. The change of the ticks is announced once, with the value the editor then holds.

The derived endpoint answers pages, single nodes and the move itself:

| Member                                                      | Description
|-------------------------------------------------------------|-------------------------------------------------------------------
| `RetrieveLevel(parentId, offset, limit, context, request)`  | A page of a level, with the number of nodes of the whole level. Counting and paging belong to the store, so a level of thousands of nodes costs one page.
| `Search(text, offset, limit, context, request)`             | A page of the nodes that match a text. The base fills the path of a match that carries none.
| `RetrieveNode(id, context, request)`                        | A node with its parent, or null when it is unknown or hidden from the caller. The base walks the parents with it.
| `MoveNode(node, parent, context, request)`                  | Moves a node and answers null, or the reason it was refused, which the editor shows. The default refuses every move.
| `BeginMove(context, request)`                               | Opens a scope around all nodes of one move, for a store that commits or announces them together. The default opens none.
| `PageSize`, `MaxPageSize`, `MaxMove`, `MaxDepth`            | The default page (50), the largest page (200), the most nodes per move (500) and the deepest path walked (64).

```csharp
public sealed class RestApiPageHierarchy : RestApiHierarchyEditor<Page>
{
    protected override RestApiHierarchyEditorPage RetrieveLevel(string parentId, int offset, int limit, IQueryContext context, IRequest request)
    {
        var level = Pages.ChildrenOf(parentId);

        return new RestApiHierarchyEditorPage
        {
            Items = [.. level.Skip(offset).Take(limit).Select(Node)],
            Total = level.Count()
        };
    }

    protected override RestApiHierarchyEditorPage Search(string text, int offset, int limit, IQueryContext context, IRequest request)
    {
        var matches = Pages.Find(text);

        return new RestApiHierarchyEditorPage
        {
            Items = [.. matches.Skip(offset).Take(limit).Select(Node)],
            Total = matches.Count()
        };
    }

    protected override RestApiHierarchyEditorNode RetrieveNode(string id, IQueryContext context, IRequest request)
        => Pages.Find(id) is { } page ? Node(page) : null;

    protected override string MoveNode(RestApiHierarchyEditorNode node, RestApiHierarchyEditorNode parent, IQueryContext context, IRequest request)
        => Pages.Move(node.Id, parent?.Id) ? null : "The page is locked.";

    private static RestApiHierarchyEditorNode Node(Page page) => new()
    {
        Id = page.Id, Label = page.Title, Uri = page.Uri, Parent = page.ParentId, Children = page.ChildCount
    };
}
```

## Functionality and Behavior

The editor opens on the node named by `data-selected`, revealing its path with one request, or on the first page of the top level. A node opens with its first page; a level that holds more nodes offers the rest with *Show more*, which reads the next page. A node that holds children shows their number. The search runs a moment after the typing pauses and lists the matches of every level, each with its path on the same line. Escape clears the search, and an empty search shows the tree again.

A click on a row ticks it, and a shift-click ticks every row between the row ticked last and this one. In the tree, the ticks stay on one level: a tick on another level starts over there. While a search runs, any matches can be ticked together. A ticked node that lies below another ticked node is not sent with a move, since it moves with that node anyway; sent on its own, it would be taken out of its parent and the subtree flattened. The bar below the list moves the ticked rows: *Move to …* opens a picker that searches the hierarchy for the new parent, and *Move to top level* moves them out of their parents. The picker lists the top level first and disables the moved nodes and every node below them, as far as the editor knows them. The move button of a row opens the picker for that row alone.

A row is dragged by itself, or together with every ticked row when it is ticked. Dropped onto the middle of another row, it moves below that row; dropped onto the upper or lower edge of a row, it moves beside that row. While a row is dragged, a zone above the list takes the drop to the top level. The list scrolls when the pointer nears its edge, and a closed row opens when the pointer rests on it. The drag runs on the rows of the editor and not through the drag-and-drop protocol of WebUI: a drag always asks for a move, even while Ctrl is held. While a row is dragged, the page beneath is shielded from the drag, so a drop zone of the page, such as an editor, an upload or a protocol target, never takes it. Without the shield, a dialog without a backdrop would hand the drag to whatever lies beside it.

A move is stored the way a control stores a change it applies at once: the cancelable before-save event, the task events around the request and the saved event. After the answer, the editor reads every shown level and the search again, since the endpoint decides where a node ends up. A move below a parent that is not shown opens the path to the first moved node. The moved rows play the change flash of WebExpress (`wx-data-changed`), and the outcome is listed below the list: the moved nodes, and each refused node with its reason.

A server side data change of the domains the endpoint declares reads the shown levels again, as `load()` does.

## Programmatic Control

### Accessing an Automatically Created Instance

```javascript
// find the host element in the DOM
const element = document.getElementById('organize');

// retrieve the controller instance associated with the element
const editor = webexpress.webui.Controller.getInstanceByElement(element);

// move two nodes below another one
if (editor) {
    editor.move(['installation', 'configuration'], 'handbook');
}
```

### Manual Instantiation

```javascript
// find the host element that carries the wx-service island
const host = document.getElementById('organize');

// create a new instance of HierarchyEditorCtrl manually
const editor = new webexpress.webapp.HierarchyEditorCtrl(host);
```

| Member               | Description
|----------------------|-------------------------------------------------------------------
| `load()`             | Reads every shown level again, as far as it was read, and the search.
| `toggle(id, open)`   | Opens or closes a node; opening reads its first page the first time.
| `reveal(id)`         | Opens the path to a node and marks it as the current node.
| `search(text)`       | Searches the hierarchy; an empty text shows the tree again.
| `move(ids, parent)`  | Moves nodes below a parent (`null`: to the top level) and answers `{ moved, refused }`, or null when nothing was stored.
| `value`              | The ids of the ticked nodes; setting it ticks exactly those.

The pure rules behind the editor - normalizing answers, the shown order, ranges, blocked targets and the body of a move - live in `webexpress.webapp.HierarchyEditorModel` (`webexpress.webapp.hierarchy.editor.model.js`).

## Events

- **`webexpress.webui.Event.CHANGE_VALUE_EVENT`**: Fired when the ticked nodes change. The `detail` object carries the ids as `value`.
- **`webexpress.webui.Event.CHANGE_VISIBILITY_EVENT`**: Fired when a node is opened or closed. The `detail` object contains `node` and `expanded`.
- **`webexpress.webui.Event.MOVE_EVENT`**: Fired after a move for the nodes that stand below the new parent now. The `detail` object contains `nodes` and `parent` (null for the top level).
- **`webexpress.webui.Event.BEFORE_SAVE_EVENT`**: Fired before a move is stored; cancelable. The `detail` object contains `action` (`move`) and `payload`, the body of the request.
- **`webexpress.webui.Event.SAVED_EVENT`**: Fired when the endpoint answered a move.
- **`webexpress.webui.Event.TASK_START_EVENT`**, **`TASK_FINISH_EVENT`**: Fired around the request of a move, with `name` `move`.
- **`webexpress.webui.Event.DATA_ERROR_EVENT`**: Fired when reading or moving failed. The `detail` object contains `action` (`load`, `reveal`, `search` or `move`) and `error`.

## Use Case Examples

An editor over the pages of a wiki, opened at a page below the first level:

```html
<div id="organize" class="wx-webapp-hierarchy-editor" data-selected="configuration">
    <wx-service hidden name="data" kind="rest" base-uri="/api/1/pages/organize" method="GET" update-method="PUT"></wx-service>
</div>
```

The same editor authored in C#, for example as the content of a modal dialog:

```csharp
new ControlDataHierarchyEditor("organize")
{
    Selected = _ => "configuration"
}
    .DataService<RestApiPageHierarchy>();
```
