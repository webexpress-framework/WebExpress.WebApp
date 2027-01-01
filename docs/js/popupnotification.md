![WebExpress](https://raw.githubusercontent.com/webexpress-framework/.github/main/docs/assets/img/banner.png)

# PopupNotificationCtrl

The `PopupNotificationCtrl` component shows short messages (toasts) in a stack at the top right of the page. The notifications reach it as messages of the **MessageQueue WebSocket**: the server pushes every notification the `NotificationManager` creates (see `WebExpress.WebApp.WebMessageQueue.PopupNotificationDispatcher`) and replays the still valid ones when a client (re)connects, for example after a page change. Client code shows a notification of its own through the same pipeline, without a request, by the local dispatch of the message queue.

```
┌PopupNotification────────────────┐
│┌Notification───────────────────┐│
││ [!] Record updated!          ×││  ← heading icon, heading, close button
││ ┌──┐                          ││
││ │☺ │ The record was changed by││  ← picture, message
││ └──┘ Dex Zogbert.             ││
││ ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀ ││  ← remaining lifetime (durability > 0)
│└───────────────────────────────┘│
└─────────────────────────────────┘
```

A notification stays until the reader closes it or its durability runs out. Closing it sends a dismiss message to the server, so a notification of the server is not replayed after the next reconnect.

## Declarative Configuration

The control is bootstrapped from a single host element carrying the `wx-webapp-popupnotification` CSS class. It takes no attributes; it empties the element and uses it as the stack. Every WebApp page renders one host (`VisualTreeWebApp.NotificationPopup`), so an application does not place it itself.

```csharp
new ControlPopupNotification("wx-notificationpopup");
```

## Data Contract

A notification arrives as a `webexpress.webapp.popup.show` message whose `notification` object is the serialized `INotification`:

|Field         |Type   |Purpose
|--------------|-------|-------------------------------------------------------------
|`id`          |string |Identifies the notification. A second message with the same id updates the alert on screen instead of adding another one, which makes replays idempotent and lets a sender keep one alert per subject up to date.
|`heading`     |string |Optional. The heading, as text. A notification without heading and heading icon shows no heading line.
|`headingIcon` |string |Optional. An icon drawn in front of the heading: a symbolic name of the icon set (`triangle-exclamation`), a resolved css class string or a legacy FontAwesome class, resolved by `webexpress.webui.IconSet`. It marks the kind of the notification at a glance and is hidden from assistive technology, since the alert type and the heading already say it.
|`icon`        |string |Optional. The address of a picture shown beside the message, usually of who or what caused the notification (an avatar, an application icon).
|`message`     |string |The body, as plain text. Markup in it is shown as text, because a notification may quote what a user wrote.
|`link`        |string |Optional. The address the notification is about; picture and message then become a link to it.
|`type`        |string |The alert class, for example `alert-warning` (`TypeNotification` on the server). Defaults to `alert-primary`.
|`durability`  |number |The lifetime in milliseconds; a value of 0 or less keeps the alert until it is closed. A positive one shows a bar of the remaining time.
|`progress`    |number |0–100 for a notification that reports the progress of something; it then expires only on the server's word. Negative for none.
|`indeterminate` |boolean |Optional, for client code. Work goes on whose end cannot be foreseen: the bar is full, its stripes move and it states no value to assistive technology. It takes precedence over `progress`.

`headingIcon` and `icon` are independent: a warning about a change by another person carries the warning triangle in front of the heading and the person's picture beside the message.

## Server Side

The `NotificationManager` (`INotificationManager`) creates notifications, globally for every user of the application or for the session of a request:

```csharp
notificationManager.AddNotification
(
    applicationContext,
    request,
    "The record was changed by <strong>Dex Zogbert</strong>.",
    durability: -1,
    heading: "Record updated!",
    icon: avatarUri,
    type: TypeNotification.Warning,
    headingIcon: "triangle-exclamation"
);
```

The notification is pushed live and kept in the session or in the global list (cluster wide), so it is replayed until it is closed or has expired.

## Client Side

A script shows a notification only on its own page by handing the message to the local dispatch of the message queue; no request is made and no other client sees it:

```javascript
webexpress.webapp.MessageQueue.dispatchLocal({
    type: "webexpress.webapp.popup.show",
    notification: {
        id: "record-changed-42",
        heading: "Record updated!",
        headingIcon: "triangle-exclamation",
        icon: "/assets/img/avatar.png",
        message: "The record was changed by <strong>Dex Zogbert</strong>.",
        type: "alert-warning",
        durability: -1
    }
});
```

The dismiss message of such a notification names an id the server does not know and is ignored there.

A notification that reports the progress of something has no lifetime of its own. The script updates it by showing it again under the same id and takes it away when the work has ended:

```javascript
const queue = webexpress.webapp.MessageQueue;
const report = (notification) => queue.dispatchLocal({
    type: "webexpress.webapp.popup.show",
    notification: { id: "import-42", heading: "Import", type: "alert-info", durability: -1, ...notification }
});

report({ message: "The file is being uploaded…", progress: 40 });
report({ message: "The records are being imported…", progress: 100, indeterminate: true });

queue.dispatchLocal({ type: "webexpress.webapp.popup.hide", notificationId: "import-42" });
```

A reader may close the notification before the work has ended. The `HIDE_EVENT` tells the script, which then stops reporting; otherwise the next report would bring the notification back. The installation of a plugin package (`plugin-package` action) reports this way.

The `popup` action (`ActionPopup` in C#) does the same declaratively on any actionable element:

|Attribute                                   |Description
|--------------------------------------------|------------------------------------------------------
|`data-wx-{primary\|secondary}-heading`      |The heading.
|`data-wx-{primary\|secondary}-heading-icon` |The icon in front of the heading (`ActionPopup.HeadingIcon`).
|`data-wx-{primary\|secondary}-message`      |The message, as markup.
|`data-wx-{primary\|secondary}-type`         |The alert class (default `alert-primary`).
|`data-wx-{primary\|secondary}-icon`         |The address of the picture (`ActionPopup.Icon`).
|`data-wx-{primary\|secondary}-durability`   |The lifetime in milliseconds (default 5000, -1 pinned).

```csharp
new ControlButton
{
    Text = _ => "Save",
    PrimaryAction = _ => new ActionPopup("Saved", "Your changes were stored.", "alert-success", 4000)
    {
        HeadingIcon = "circle-check"
    }
};
```

## Styling

The look comes from the stylesheet `webexpress.webapp.popupnotification.css`, which every WebApp page includes. The stack is fixed at the top right of the viewport (`top: 5em`, `right: 2em`, 25em wide) above the page content, and a new notification is added below the ones already shown. Every notification is a Bootstrap alert (`alert`, `fade`, `show`) with the alert class of its `type`, so its colors follow the theme; the stylesheet only adds the shape: rounded corners, a shadow, room for the close button at the top right and the layout of heading and content.

- **Heading.** An empty heading line is hidden. When it carries a heading icon, icon and text sit side by side, the icon on the first line, so a long heading wraps under its own text and the icon keeps its size.
- **Picture.** The picture beside the message is at most 48 × 48 pixels; without a picture the message takes the whole width.
- **Link.** A notification that names a link is not drawn as a link: picture and message only show the pointer and a light background under the cursor, since the whole notification is the thing being pointed at.
- **Lifetime.** A notification with a positive durability or a progress shows a thin progress bar (`progress`, `progress-bar`) at its bottom; the bar of a progress is higher (`wx-popup-progress`), because it is what the notification is about.
- **Animation.** A notification slides and fades in (220 ms) and out (260 ms, `wx-popup-hiding`), and the ones below move up as it collapses. With `prefers-reduced-motion` both animations are reduced to a single frame; the alert is removed all the same.

An application restyles the control by overriding these classes in a stylesheet of its own or in its theme:

|Class                   |Element
|------------------------|----------------------------------------------------------
|`wx-popupnotification`  |The stack (the host element).
|`wx-popup-alert`        |One notification, together with its alert class.
|`wx-popup-heading`      |The heading line; hidden while empty.
|`wx-popup-heading-icon` |The icon in front of the heading.
|`wx-popup-heading-text` |The text of the heading.
|`wx-popup-content`      |Picture and message; with `wx-popup-content-link` when the notification names a link.
|`wx-popup-icon`         |The picture (`wx-popup-icon-empty` when there is none).
|`wx-popup-message`      |The message.
|`wx-popup-close`        |The close button.
|`wx-popup-hiding`       |Set while the alert animates out, before it is removed.

## Events

The control raises its event on the host element (the stack), not on the single alert, and the event bubbles, so a script listens on the host or anywhere above it, for example on `document`. Besides the fields named below, `event.detail` carries `sender` (the host element) and `id` (the host's id). Nothing is raised when a notification appears or is updated: a script that shows a notification itself already knows that. The event is raised only once the alert has been removed from the page, after the hide animation; it does not say whether the reader closed the notification or its lifetime ran out. `HIDE_EVENT` is the framework's general event, which other controls (sidebar, dismissible panel, master-detail) raise as well, so a listener above the host checks the notification id.

```javascript
document.addEventListener(webexpress.webui.Event.HIDE_EVENT, (event) => {
    if (event.detail.message === "record-changed-42") {
        // the notification is gone; show it again on the next change
    }
});
```

The listener in the example reads the notification id from `event.detail.message`. The table lists the event the control raises, with the fields of its detail and the moment it is raised:

|Event                               |Detail              |When
|------------------------------------|--------------------|-------------------------------------------
|`webexpress.webui.Event.HIDE_EVENT` |`{ message: <id> }` |An alert was closed or has expired and was removed.
