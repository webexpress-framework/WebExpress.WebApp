namespace WebExpress.WebApp.WebControl
{
    /// <summary>
    /// Defines how a declarative template binding writes a value of a tab item into the elements of
    /// a pane.
    /// </summary>
    /// <remarks>
    /// A tab template renders once on the server and is instantiated into one pane per tab; a
    /// binding (<see cref="BindTemplate"/>) names a key of the tab item or of its binding map, an
    /// optional target selector resolved within the bound element (<c>self</c> or none for the
    /// element itself) and, depending on the mode, a name. The mode is emitted in lower case as
    /// <c>data-wx-bind-&lt;key&gt;-mode</c>; <see cref="Text"/> is the default and is not emitted.
    /// A value the item does not carry is bound as an empty string.
    /// </remarks>
    public enum TypeBindMode
    {
        /// <summary>
        /// Writes the value as the text content of the target, replacing its children. No name is
        /// needed. This is the default mode.
        /// </summary>
        Text,

        /// <summary>
        /// Writes the value as the inner markup of the target, replacing its children. The value
        /// is sanitized before it is inserted, because bound values are data. No name is needed.
        /// </summary>
        Html,

        /// <summary>
        /// Writes the value into the attribute of the target the binding's name gives, replacing
        /// what the attribute held. Without a name nothing is written.
        /// </summary>
        Attr,

        /// <summary>
        /// Assigns the value, unconverted, to the DOM property of the target the binding's name
        /// gives (for example <c>disabled</c> or <c>checked</c>). Without a name nothing is
        /// written.
        /// </summary>
        Prop,

        /// <summary>
        /// Adds the value as a CSS class of the target when the binding carries a name; without a
        /// name the value replaces the whole class list of the target.
        /// </summary>
        Class,

        /// <summary>
        /// Writes the value into the CSS property of the target's inline style the binding's name
        /// gives (for example <c>border-color</c>). Without a name nothing is written.
        /// </summary>
        Style,

        /// <summary>
        /// Adds the CSS class the binding's name gives to the target when the value is truthy and
        /// removes it otherwise. Without a name nothing is changed.
        /// </summary>
        Toggle,

        /// <summary>
        /// Sets the query parameter the binding's name gives to the value on every address the
        /// target carries (<c>base-uri</c>, <c>href</c>, <c>src</c>, <c>data-uri</c>,
        /// <c>data-rest-uri</c>, <c>data-wx-primary-uri</c>, <c>data-wx-secondary-uri</c>). A
        /// parameter of that name is replaced; the path, the other parameters and the fragment
        /// are kept exactly as rendered, so the parameters the page wrote into an address survive.
        /// An attribute the target does not carry is not created, and an empty value or a missing
        /// name leaves the addresses unchanged.
        /// </summary>
        Query
    }
}
