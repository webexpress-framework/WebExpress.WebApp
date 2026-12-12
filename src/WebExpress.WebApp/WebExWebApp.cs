using System.Runtime.CompilerServices;
using WebExpress.WebCore.WebAttribute;

[assembly: SystemPlugin("WebExpress.WebUI")]
[assembly: Icon("/assets/img/webexpress.svg")]
[assembly: InternalsVisibleTo("WebExpress.WebApp.Test")]

namespace WebExpress.WebApp
{
    /// <summary>
    /// Represents the WebExWebApp class which is a part of the WebExpress.WebWebApp namespace.
    /// This class is internal and is intended for use within the WebExpress.WebApp assembly.
    /// </summary>
    internal class WebExWebApp
    {
    }
}
