![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# Arranging REST tables and lists

A [quickbar](../../WebExpress.WebUI/docs/js/quickbar.md) reshapes a table or list in a click: its Quickfilter decides which records are visible, its Quicksort their order, its Quickgroup the sections they fall into and its Quickhierarchy the tree they form. For a REST table or list the server does the work, because a page holds only part of the result: ordering, grouping or nesting the page would arrange the page rather than the result.

`RestApiTable<T>` and `RestApiList<T>` therefore carry an abstract model for arranging records. An endpoint declares once which orders, groupings and hierarchies it offers; the quickbar lists them through the endpoint and sends back the id the user chose. The arrangement stays a view configuration of the endpoint and never becomes part of the data model - the same records form a parent/child tree in one view and a dependency chain in the next.

## Query parameters

|Parameter |Meaning
|----------|-------------------------------------------------------------
|`o`, `d`  |The order: the id of an order the endpoint declared, else a column id (table) or a property path (list), and its direction `asc` or `desc`. An unknown value leaves the order alone.
|`g`       |The id of a grouping the endpoint declared.
|`h`       |The id of a hierarchy the endpoint declared. 
|`arrange` |Present: the endpoint answers with what it offers instead of records - `{ sorts, groupings, hierarchies }`, each entry `{ id, label, icon, custom, section }`. `custom` marks an arrangement the user defined (`IArrangeDefinition.Custom`), which the quickbar offers to edit through the `EditAction` of its item and opens its `ManageAction` on; `section` is the heading the chip's menu lists the entry under. 

Unknown ids of `g` and `h` are ignored, so a stale bookmark shows the flat result rather than an error.

## Declaring the arrangements

```csharp
public sealed class TaskTable : RestApiTable<TaskItem>
{
    protected override void ConfigureArrange(ArrangeDefinitions<TaskItem> definitions)
    {
        definitions
            .SortBy("urgency", "Priority", "Urgency", "fire")
            .SortBy("updated", "Updated", "Last update")
            .GroupBy("assignee", x => x.Assignees, "Assignee", "user")
            .GroupBy("status", x => x.Status, "Status")
            .HierarchyBy("parent", x => x.ParentId, "Parent", "sitemap")
            .Hierarchy(new ArrangeHierarchyByRelation<TaskItem>("deps", RelationRegistry.GetType("blocks"), x => Links.Of(x.Id)));
    }

    // a grouping or hierarchy arranges the whole result before a page is cut, so the
    // endpoint hands over its records and says once how a record becomes a row
    protected override IQueryable<TaskItem> RetrieveSource(IQueryContext context, IRequest request) => Tasks.AsQueryable();

    protected override RestApiTableRow CreateRow(TaskItem item, IEnumerable<RestApiTableColumn> columns, IQueryContext context, IRequest request)
        => new() { Id = item.Id.ToString(), Cells = columns.Select(c => new RestApiTableCell { Content = item.ValueOf(c.Id) }) };
}
```

`RetrieveRows` and `RetrieveItems` are virtual: an endpoint that overrides `RetrieveSource` and `CreateRow` (or `CreateListItem`) needs neither. An endpoint that offers a grouping or hierarchy but returns no source answers `501`, rather than a result that is silently wrong.

## The model

|Type                    |Purpose
|------------------------|-----------------------------------------------------------------
|`IArrangeSort<T>`       |An order. It works on the query (`Apply(query, descending)`), so a database carries it out and it spans the whole result. `ArrangeSortByProperty<T>` orders by a property path; a missing intermediate object sorts as no value.
|`IArrangeGrouping<T>`   |A grouping: `KeysOf(item)` yields the keys of the groups a record falls into - several keys put it into several groups - and `Describe(key)` labels, colors and places a group (`ArrangeGroup.Order`, then the label). `ArrangeGroupingBy<T>` groups by a selector.
|`IArrangeHierarchy<T>`  |A hierarchy: `ParentsOf(item)` yields the ids of the records a record hangs below. `ArrangeHierarchyBy<T>` reads them from a selector, `ArrangeHierarchyByRelation<T>` from links of one `IRelationType` - a record hangs below the records that link to it, or below those it links to with `Inverse`.
|`ArrangeDefinitions<T>` |What an endpoint offers, filled in `ConfigureArrange`.
|`ArrangePipeline<T>`    |Arranges the matches of a query: builds the forest, groups its roots and cuts out a page.

An application extends the model by implementing the interfaces - a grouping into "overdue" and "due this week" from a due date, or a hierarchy that follows a reporting line kept in another system.

## How a result is arranged

1. The query is filtered (search or WQL, then quickfilters) and ordered (`o`/`d`), but not paged.
2. With a hierarchy, every match is placed below its parents. A parent the filter hides is loaded from the source - one query per level - and marked as context (`"context": true`), so the path to every match stays intact. A record with several parents appears below each; a cycle is cut where it would return to a record on the path, and records that only reach each other through a ring get the first of the ring as root. Each level follows the order of the query, an ancestor ranking with its earliest match.
3. With a grouping, the roots are split into groups. Every top-level row carries its group key (`"group"`), and the response lists every group of the whole result with its full size (`"groups": [{ key, label, icon, color, count }]`), so a header counts what its group holds rather than what the page shows.
4. The page is cut from the roots in group order; `pagination.total` counts roots, so a page never cuts a branch.

## Binding

Inside a ViewState, a `ControlDataQuickbar` writes the arrangement into the shared state; the resource sends it when it declares the parameters:

```csharp
new ControlViewState<DataQueryState>("tasks")
    .Resource<TaskResource>(r => r.Service<TaskTable>()
        .Page().PageSize().Search().Filter().OrderBy().OrderDir().GroupBy().Hierarchy());
```

`ControlDataQuicksortItem`, `ControlDataQuickgroupItem` and `ControlDataQuickhierarchyItem` take their options from the endpoint (`RestEndpoint`), so the bar offers exactly what the endpoint declares.
