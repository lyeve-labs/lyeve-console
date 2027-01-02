# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions are listed newest first.

## [Unreleased]

### Added

- Restoring an archived tenant asks for your authenticator code, or your password when your account has no second factor, when the engine asks to confirm it. An engine that does not ask restores the tenant as before.

## [0.37.0] - 2027-01-04

### Added

- Saving an OAuth or SAML provider asks for your authenticator code, or your password when your account has no second factor, when the engine asks to confirm it. Engines before 0.71.0 do not ask, and the form saves on them as before.
- After you set an account's password or delete an account, the Users page says how many active API keys that account created are left, and links to them. With several tenants, it says that only the account's own tenant was checked. The API keys page can show only the keys one account created.
- The sign-in page can sign you in with a passkey on another device. It shows a QR code, and the device that scans it shows which site and network the sign-in came from before it asks for the passkey. A console that asks for a tenant at sign-in does not offer it. It needs engine 0.71.0 or later.
- A Requests page in the menu lets an editor, an admin or a super admin ask for time off, an expense, equipment or access. The form fills in the signed-in account's address as the requester, and a person whose role cannot read requests can still send one. The four content types come with the approvals preset, which needs engine 0.71.0 or later.
- With Builder Pro, an Organizations page under Access groups a tenant's accounts into organizations. An admin or a super admin creates, renames and deletes an organization, and adds or removes its accounts. A super admin can add any account of the tenant, and an admin can add a member of one of its sites. It needs engine 0.71.0 or later.
- A Site members page under Access shows who can sign in to each of your sites and who was invited. An admin or a super admin invites a person by email, sends an invitation again or revokes it, and disables or enables a member. The page also turns sign-up on or off for a site and chooses the content types open to its members. It needs engine 0.71.0 or later.
- A new server key on the builder settings page lets a site's server show the sign-in page and sign the site's members in. A key made before cannot, so the page asks for a new one beside it. It needs engine 0.71.0 or later.
- The Users page names the site member role in words. Giving a site member another role removes the member role, and the form says so before you save.
- A permission rule can cover the entries of a person's organization, beside the entries they own and those whose parent they can read. The table on the Permissions page says in words which entries a limited rule covers. The rule editor also offers the site member role, says that its rules apply only to accounts with no other role, and warns before a rule opens every member's entries to all of them. It needs engine 0.71.0 or later.
- The Schema builder can record the owner of each entry, so a permission rule can limit people to the entries they created. Entries saved before the setting is on have no owner. Clearing the setting loses every entry's owner, so the save asks first. It needs engine 0.71.0 or later.
- The Schema builder can record the organization of each entry on a content type that records owners. Clearing the setting removes the column, so the save asks first. On such a content type, public delivery cannot be turned on. It needs engine 0.71.0 or later.
- A content type's entries open as a board, with a column for each option of a field that holds one of a set of options, or as a month calendar of a date field in your own time zone. Moving a card saves the new value, and a move the content type does not allow puts the card back and says why. A content type with no entries shows its first-run state, and filters that match nothing keep the month with a way to clear them. The table stays the default.
- With engine 0.70.0 or later, the assistant panel shows a reply as it is written. While PII masking runs with its built-in rules, the reply appears whole once it is finished. A reply you stop keeps the text received so far, and a reply that is cut off is marked as interrupted and offers another try. A screen reader hears each reply once, when it is complete.
- A line under the assistant's message box says that the assistant is AI, not a person, and asks you to check its answers before you rely on them.
- The permission rule editor shows a limit that keeps a role to the entries a person owns, or to entries whose parent they can read. It keeps the limit when you save and lets you set or remove it, where a save of such a rule was refused before. On an engine with several tenants it says that the rule applies in every one of them. Engines before 0.71.0 do not report these limits, so the editor does not show or save them there.
- The Settings tab of Search says what visitors can find in each public content type, and a new Edit rule button limits it. You choose the fields a search matches and the conditions an entry must meet, or let the search follow the permission rule for visitors.
- A webhook can listen to changes of your content types: one created, updated, renamed or deleted, a removed field whose data waits to be dropped, that drop applied, and a type change that was refused. It can also receive a count of refused writes once a minute. It needs engine 0.68.0 or later.

### Changed

- The optional Organization field on the sign-in, password reset and email link pages is now called Tenant. Organization now means a group of accounts inside a tenant.
- Saving a permission rule or creating a role shows a confirmation, and keyboard focus returns to the button that opened the drawer. A custom role is offered only read on content types, because only editor, admin and super admin can create, update or delete entries. The table marks a write such a role holds as having no effect, and the rule drawer still lets you remove it.
- The Permissions page explains its marks above the table, says in words how much each role is allowed, and lists each row's actions on a phone.
- The entry editor shows its fields first and keeps Save in reach of the keyboard, with review and release details in a side column on a wide screen.
- The console runs on version 0.76.0 of its component kit. A hint opens once the pointer has stayed on its control for a moment, so moving across a toolbar no longer flashes one after another. The button that changes light and dark now reads "Color scheme". Tables keep the column of row actions at the end while the rest scrolls, so a phone never loses the controls. On a phone the header shows only the current page's name, and stats that refresh while a page is open keep their digits one width, so a changing value no longer moves.
- The Users and Tenants lists put each row's actions in one menu with text labels, and tabbed pages no longer repeat the open tab as a heading.
- In focus mode, the flow editor keeps its toolbar on one row from a window 1024 pixels wide, with what does not fit one menu away, and keeps node names whole. The palette and the node inspector spell plugin names the way people write them, such as AI, GraphQL and gRPC.
- On the cache rules page, you choose the tag to purge from the tags your rules use, and Purge all stands apart as its own action.
- The header shows the database status as a small icon that names its state on hover and keyboard focus, in place of a green Database synced label.
- After an erasure on the Privacy requests page, a message that stays until you close it or erase again lists records to check by hand, such as audit log entries whose account cannot be read. It needs engine 0.71.0 or later.
- A page for something that no longer exists, such as an entry, a release or a tenant, says so in one sentence. The pages of releases, flows and experiments lead back to their list.
- On a phone, the Schema builder gives its list of content types the full height until you open one.
- The Imports page folds its explanation once the history holds an import, and the Plugins page shows two lines of each description on a phone.
- Users, API keys and Permissions show the names of the built-in roles in words.
- Each scope of an API key is one tag that does not wrap, and an overview figure with no value shows a dash.

### Fixed

- The Schema builder no longer changes another tenant. When an account of another tenant signed in from another tab, a page opened before that could save or delete a content type there. The page now says that another tenant's account is signed in, changes nothing and keeps your edits.
- Save in the Schema builder says when your session ended, keeps your edits and links to the sign-in page in a new tab. Sign in there, then save again. When the save had already renamed a field, or an earlier save got no answer, the message says so. When the account signed in now cannot change content types, Save says that too. Before, it showed no message or asked you to check whether the change was saved. Preview, rename, delete, import, history and the saved diagram layout say so as well, and so do the actions on pending and failed migrations.
- A notice that is on a page from the start no longer folds and opens again while the page loads, which moved everything below it.
- The Privacy requests page tells the reasons an export is incomplete apart, each with what to do. Before, it called each one a plugin that failed and asked you to export again. A tenant the export did not cover, records shared with another account and a plugin that is not running are reported by engine 0.71.0 and later. An export that covers no tenant, which older engines can return too, no longer reads as complete.
- On a phone, the result of an export on the Privacy requests page no longer runs past the edge of the screen, and the keyboard can scroll it.
- An import of content types whose answer cannot be read no longer says that every content type already matches. After a check you can try again, and after an import the page asks you to check whether the content types were imported. The sentence also stays away while a content type in the file points at a missing one, and when a later check fails.
- The Privacy requests page says when an erasure only waits for a legal hold on another account to end, and asks you to run it again after that. Before, it sent you to the engine log for a failure that was not there. It needs engine 0.71.0 or later.
- A value you may read and not change stays in reach of the Tab key, and a screen reader announces it as read-only. Before, the control was disabled and the keyboard skipped it. This covers read-only fields of an entry, content history choices set by the environment, the kind and the fixed address of a datasource, the paid stage settings of a review definition, the CPU and memory choices of the runtime settings, and a telemetry destination your license does not include. It also covers what an edit form shows and cannot change: the kind and model of an AI price, a fixed AI retention window, the type of an analytics or audit log destination, the key of a flow variable, a tenant's slug, and the email of an account or a tenant member. The timeouts and the Run hooks asynchronously checkbox of the goroutine engine are read-only as well for an account that cannot tune it. It also covers the Schema builder for a role that may not change content types, and the settings a saved content type always keeps. Number fields outside an entry, date fields, switches, option lists and lists of checkboxes are still skipped.
- The Content history settings page holds still while it loads. The notice about environment variables folded and opened again above the form, and the boxes for stored limits opened late, which pushed the page down on a phone.
- In the Schema builder, every field of a content type is a list item for a role that may not change content types, so a screen reader counts them all. The list and its rows no longer stop the Tab key for that role, since it cannot move a row.
- The Schema builder saves a content type whose index names its created or updated time, which engine 0.71.0 and later accept. It called the time a field that does not exist, and refused every save of such a type until the index was changed.
- The Configuration page says where to set a value that cannot be edited in the console, and when the engine then needs a restart. It suggests the tag in the configuration file only where the tag works, which it learns from engine 0.71.0 and later. A secret that nobody set no longer reads as stored.
- When the save of a webhook that gets a new signing secret has no answer, the page says how to get another secret. This covers failure alerts on jobs, probes, errors and log volume, analytics destinations and audit streaming. The Jobs list is read again as well, so a job that was stored shows before you send it a second time.
- A drawer keeps what you typed when its plugin stopped, or its license ended, before you saved. Before, the page changed to a notice and the drawer closed with your text.
- The review panel of an entry says when the engine is unavailable or the request rate was exceeded, and has a Try again button. Before, it said for every failure that the review plugin was not running.
- Sending a new entry again after a first try that got no answer no longer stores it twice, unless you change its slug. The page says that the entry was already created and links to it. For a slug you typed, it says that your first try may have created the entry.
- The AI settings page refuses a transcript retention under 1h. Before, it saved and showed the shorter window, and transcripts were kept for 720h. When the environment or the configuration file sets a shorter window, the page shows the one in force.
- Creating a synonym group for a term that already has one says so under the term and tells you what to do. Before, the drawer read "failed to create synonym".
- Cache > Stored offers an admin a Flush button for each tag of the tenant's own cache rules. Before, only a super admin could flush one tag. The question no longer says that every tenant loses the entries: a tag belongs to one tenant. Flushing a full tag as the table shows it needs engine 0.71.0 or later.
- The table on Cache > Stored wraps long tags, so Expires no longer falls past the edge of a 1440 pixel window.
- The notice on Quotas and usage gives each reason a quota does not stop its tenant. Before, it said Hard limit was off for a quota that had it on and only lacked the block.
- With no broker set, Last publish on the Message broker page shows when the engine last handled an event. Before, it said that nothing had been published beside a count of events.
- The Message broker page says that its publish counts start again when the engine applies new broker settings, which engine 0.71.0 and later do, and that the outbox counts do not. Before, it named only a restart.
- Settings > Storage says where uploads go when no provider of the tenant can take them: to the default tenant's provider or to the engine's own directory. It also says when the health report could not be loaded. With engine 0.71.0 or later, it also names the engine's directory alone to the default tenant, and no provider to a super admin with no tenant.
- The job drawer locks the Slack, Discord, webhook and PagerDuty fields when your license does not include them, and says why. Before, they looked usable until the save was refused. This needs engine 0.71.0 or later.
- Content activity names a change to the history settings and a deletion of history in words, and the profiler sets the endpoint count apart from the sentence before it.
- A sign-in and a trusted device are told apart by the browser's language, encodings and client hints as well as its name. The console sent its own server's for everyone, so two browsers with one name behind one address read as one device. A device you trusted before this release has to be trusted again. Recognizing a trusted device at sign-in needs engine 0.71.0 or later.
- The drawer that adds an address to a tenant's deny list warns a super admin too that denying their own address would lock them out. A denied super admin keeps access only until their session token expires.
- When you remove the allow entry that keeps your own address from being denied, the tenant's rate limits page says that it would lock you out and that you remove the deny entry first. It needs engine 0.71.0 or later.
- **Generate token** on the API access page says when the account needs a second factor to sign in. It showed neither a token nor an error.
- The Trusted devices page keeps the form to trust this device when the device looks like one you already trust. The page compares only the browser, so on a second network it said the device was trusted when a sign-in from there would not be recognized, and you had to forget the device first.
- The Trusted devices page still says which trusted device you seem to be using while a search or a later page leaves that device out of the list.
- An import of content types that already match says that nothing was imported. Before, when the types came to match between the check and the import, it said that 0 content types were imported.
- An entry asks before a link you added or removed in a relation field is lost to a page change, a reload or a restore, and the note beside **Publish** counts it as unsaved. It asked about the entry's other fields only, so the change was lost without a question.
- The Translations panel says why translations did not load, such as an engine that is unavailable or a role that cannot open them. It offers **Try again** when that can help, and what you typed stays on the page. Before, it said for every failure that the localization plugin was not running.
- A failed save, delete or import no longer replaces the page with the error page when the engine is down, so an open form keeps what you typed. This covers admin tokens, schema presets, the Schema builder, residency regions, site members, builder connections and queued migrations.
- **Save** works again after an entry was saved and one of its links was not. The second try was refused, and the page said that someone else had changed the entry.
- Saving a translation keeps the stored text of a field that is no longer marked as translated. It was deleted without a word.
- A required field can stay empty in a translation, as the line under it says. The browser refused the save.
- **Save** and **Create** on an entry send nothing while a field is wrong. The entry was sent anyway, and a typed translation was asked about first.
- When the answer to a write is lost, more places say so instead of asking you to try again, which could repeat it: the import wizard, the API labs, the API reference, the assistant, a queued schema change and a logo upload. A new API key, a rotated webhook secret and MFA backup codes say how to get a value you can copy.
- After a create that may have gone through, the list behind the form is read again on most pages if the engine answers, so you can see whether it did before you try again. On Users, Tenants, Data residency, Synthetic monitoring and some settings pages, reload the page to see it.
- A rich text translation you typed and then cleared counts as empty, so readers get the source text. A translation already saved that way says so, and **Save** clears it. It was saved as an empty paragraph, and the page counted it as unsaved text.
- **New rule** on the Permissions page offers the builder's own content types while the builder runs. A deleted rule on one of them could not be added again, and without it an editor cannot edit pages.
- A console container started with `HOST` set to one address, or with `http_proxy` set, reports healthy once it serves. The image's health check asked 127.0.0.1 whatever `HOST` said, and went through the proxy.
- **Save** on an entry changes only the links you added or removed. It removed any link another person added while the entry was open.
- The form of a **Webhook delivery** probe shows the fields and values the response must have, and lets you change or remove them. Only the API could show them before. Engine 0.71.0 and later check them, and earlier engines check only the status code.
- The Cache page calls a provider **Healthy** only when a circuit breaker watches it. An in-memory provider reads **No circuit breaker**, and a provider whose breaker is off reads **Circuit breaker off**. Engines before 0.71.0 do not say whether the breaker is on, so a networked provider reads **Not reported** there until its breaker trips.
- An open entry and the New entry form keep working when someone adds a field to the content type. The next reload stopped the page with your typed text on it. The new field now shows, and what you typed stays.
- An open entry shows the links a reload brings, such as one another person added or one that could not be loaded before, and keeps the change you made to that field. The field kept its old links, and the next **Save** removed the others.
- After **Entry created. Your role cannot open entries**, the next entry you type stays when the page reloads. The form was cleared again.
- A field whose type changed while its entry is open shows the stored value. Text typed before the change was saved under the new type, so a word could turn a **false** into **true**.
- Text typed for a translation stays when you save another language, mark a translation as translated or restore the entry. The page filled every language again. **Save** on the entry asks first while a translation holds unsaved text.
- The Streams tab says which writes send an event: publishing an entry, or saving a published one. It said that saving any entry sends one, and a draft sends none.
- The question before you delete a retention policy says that entries another policy covers are still deleted. It said that they were kept.
- The rate limits page says **Enforced on this page** when the rules take more than one page. The count read as if every other rule was off.
- An entry created through the Content API says so when the Admin API returns another slug for it. The Content API lets two entries share a slug, and the console's copy of the second gets a suffix. Nothing showed it before.
- The Check step of an import says that there is nothing to import, and what to do about it, when every row would be skipped or rejected. A file with only a header says that it has no rows. A screen reader reads these out. It said that every row passes, or to import now, beside a button that was off.
- An entry asks before typed translation text is lost to a link, Back or a reload. It asked about the entry's own fields only. Text typed for one entry no longer shows on the next one you open.
- A relation field, and a list filter on one, say when your role cannot view the linked entries. They asked you to reload the page, which could not help.
- A click into a rich text field that ends in a heading, a quote or a code block no longer adds an empty paragraph, which the next save then stored.
- The flow editor marks the trigger field that has a problem. The problem was listed under Other issues. A masked value in a note now says which note holds it.
- **Create server key** says when the editor role cannot read one of the builder's content types, the sign-in page's included, because the site's server cannot draw every page then. It said only that the key was created.
- A console container started with another `PORT` reports healthy once it serves. The image's health check asked port 3002 whatever the setting, so an orchestrator restarted a console that worked.
- When the engine fails or its answer is lost while you save, delete or run something, the console asks you to check whether it happened before you try again. It said that the change could not be made, although the change may have been saved.
- A pending or failed migration no longer covers the button that opens the navigation on a narrow phone. In a window narrower than 640 pixels the header shows its count beside the icon, without the word. A count over 99 shows as 99+.
- The Goroutines page says that only a super admin can see the tracker. It told an admin that the tracker could not be loaded, beside a list of 0 owners.
- **Try it** on the API reference keeps the path you typed after you press Send. The path went back to the documented one.
- Search shows the text around each match. The results had no such text before. If the engine searches with Meilisearch, this needs engine 0.71.0 or later, because an older one sends the whole text.
- The flow editor offers a filter for a content event. It offered one for a system event only, although the engine applies it to both.
- A replay set tells a response whose body matched from one whose body could not be compared, because the capture has no response body. Both read Same before.
- The **Event type** hint on a new retention policy says that an empty value also covers events another policy keeps for longer. It said such events were left out, and they were deleted by the shorter policy.
- A Plausible destination asks for its **Endpoint**. The form said an empty one sends to the hosted service, and no event was sent. A destination saved without one still sends nothing until you enter its settings again.
- The Two-factor authentication tile in Settings no longer offers recovery code management, which the page does not have.
- The Streams lab says that a content event has the action, the entry's id and its content type. It said the event carried the whole entry.
- The cache Overview says that the circuit breaker is off by default, and which providers can have one. It said every provider had one.
- The alert for a cache provider that its circuit breaker switched off says that the cache runs on another provider only while one does. With none running, it says that nothing is cached until one recovers. Before, it always said that another provider was taking over.
- The fallback transport on Email says that a change applies to the next message. It said to wait for an engine restart.
- Rate limits says that saved custom rules that are turned on still apply when your license does not include changing them. It said they were not enforced. The warning about denying your own address shows only to an admin, because the check does not apply to a super admin.
- The Recommendations page asks for the reader's own token on every call. It said an API key would do, and a call with a key is not counted for any reader.
- A flow, a datasource, an account or a runtime setting refused for a masked value names that as the cause, and the flow canvas marks the node that holds it. The flow editor asked you to fix the definition instead.
- A review can be assigned or escalated to the account made at setup. The pickers left it out in the default tenant once a second account existed.
- Content history says how much more space versions take when they are larger than full copies. It said 0.0% less.
- A rich text field whose editor could not load says so and offers Reload, and a save leaves its text as it is. It looked like an empty field before. The two-factor page does the same for its QR code, and the secret beside it still works.
- An entry whose linked entries your role cannot view says so. It asked you to reload the page, which could not help.
- The Translations panel shows a rich text field stored as a document. It opened empty and counted as not translated, and a save removed the translation of that field. A save now keeps the stored document when you did not edit it.
- A release that is still being published says so after you publish it, and when you open it. The page said it was published, and its Schedule card said it would not be.
- The sign-in form keeps the email and tenant you typed when a sign-in is refused. A wrong password emptied the email.
- Creating the first super admin shows only what is wrong now. A refusal from an earlier try stayed on the page beside the new message.
- Data residency lists a region that was created but could not be closed to new tenants. It was missing until you reloaded the page.
- The ranking weights stay in their boxes after you save them. The boxes were empty until you reloaded the page.
- **Create server key** makes a key that can read the site's pages. It had no role, so the engine refused every page the site's server asked for. The page marks a server key that has no role, so you can replace it. An admin now needs the editor role as well to create one, because the engine lets only a super admin give a role they do not hold.
- The New provider form on Storage opens with **Enabled** off, so you can test a provider before it receives uploads.
- Content history no longer saves Selected types with no content type chosen. Clearing the last one while that mode was already on saved without an error, and no content type kept versions from then on.
- A question or message about a row names the row as it is now. The question before a tag purge never named the tag you chose, a tenant enabled or disabled a second time showed the wrong message, and a renamed row kept its old name.
- The Check step of an import that only creates entries says how many rows would be skipped, apart from the rows it would import, and the Import button counts only the rows it adds. The skipped rows were part of one number before. It needs engine 0.71.0 or later, and with an older engine the step reads as it did.
- Saving a Google Cloud, Azure or local storage provider keeps its region. The form had no field for it, so every save erased a region set through the API, and uploads of a tenant that must stay in that region were then refused. The form now has an optional Region field for these three types.
- A new budget's **First day** and **Last day** follow the period, so a quarterly or annual budget covers this quarter or year until you choose a day yourself. They stayed on the current month before. The form asks for whole months, because a budget counts a month's metered costs only when it covers the whole month. The Budgets page names each budget that starts or ends partway through a month and has not ended, so you can delete it and create it again with whole months.
- The page editor under Customization keeps everything you have not saved when a save is refused or gets no answer. The blocks added since the last save were cleared before.
- A logo or tab icon address you typed stays in its field when its save is refused, or when you save another form on the Customization page.
- The Quotas table compares a tenant's request limit with every request its quota counted, with an API key or not. It counted only requests made with an API key, so a blocked tenant could show 0 used. The column and the limit's field are now called Requests, and API calls means requests made with an API key. It needs engine 0.58.0 or later, and an older one shows the limit alone.
- After Save, a setting's field on the Configuration, Email and AI settings pages keeps the value you saved, and Save is off until you change it again. The field went empty although the value was stored. A credential's field still empties, because a stored credential is never shown.
- The Storage page follows the region a tenant's data must stay in. It names only a provider in that region as the one that receives new uploads, marks the others as outside it, and says when no provider there can receive any. Before, it could name a provider in another region while the engine refused the uploads. While the health of the providers cannot be loaded, a row reads Health unknown rather than Ready. The region needs engine 0.71.0 or later.
- The Observability page shows the latency rankings to a super admin only. The engine refuses them to every other role since 0.60.0, so an admin was shown a table that always failed to load.
- The tabs that open another page, such as those on Cache, Audit log, Search and AI, are links. They open in a new tab with a middle click and work before the page's scripts have loaded, and a screen reader announces them as links and names the page that is open. They were buttons, so a middle click opened nothing and a click before the scripts had loaded was lost.
- The Storage page marks the provider that receives new uploads the way the engine picks it. It passes over a provider that is out of use after failed health checks, and two providers with the same priority or cost weight no longer show the wrong one. A row says when its provider is out of use or not loaded, where it read Ready before, and the page says when it cannot load the health of the providers.
- The database status in the header no longer turns green after a migration failed. It says how many failed, and its dialog lists each one with buttons to try it again or dismiss it. It needs engine 0.71.0 or later.
- Applying the pending migrations is no longer announced as done when another server was applying them or a content type was being changed. The dialog stays open, says so and lists what is still queued.
- When applying the pending migrations fails, the dialog stays open, gives the reason and lists what is still queued. The reason was drawn in the header, where it covered the button that opens or folds the sidebar in every window up to 1440 pixels wide.
- In the comments of an entry, choosing Resolved while a reply box is open shows only the resolved threads. The open threads and the reply box stayed on the page until you left it.
- With reduced motion, a flow opened from the list is full screen from the first frame. The console's sidebar and header were drawn around it for a moment first.
- With the assistant open beside the flow editor in a narrower window, the save status's hint opens above the status where there is room. It opened over the toolbar's second row, where it took the click meant for Focus mode, Test, Save or Undo.
- The live log tail keeps following new lines for a reader whose system asks for reduced motion. After a burst of lines, the newest lines stayed out of view until you scrolled back down.
- Moving a card on the board or saving the entry form no longer overwrites a change someone else saved after you opened the entry. The console says that the entry changed and asks you to reload it, and the board puts the card back. Engines before 0.71.0 do not report entry versions, so a save there works as before.
- The builder settings page keeps the values you saved after Save. A content type you had just ticked read unticked until you reloaded the page.
- A screen reader meets each section of the flow palette once. Each category was announced as two nested regions.
- The width lock in the header of the schema, flow and API reference panes shows its name on hover and keyboard focus.
- In the flow editor, what you type for a node stays with that node. A JSON setting, a header or an id still being typed when you pressed another node was saved into the node you pressed, and pressing the trigger lost it. The settings panel also no longer keeps the fields of the node or trigger you selected before, or of the type a node had before an undo.
- In the flow editor, what you have in the middle of the canvas stays in the middle, at your zoom, when you fold the sidebar or a side panel, or resize the window. The flow slid off center, and in a narrower window part of it left the canvas.
- A flow node whose connection points carry no names no longer shows a blank band above its summary, and the arrow of a connection keeps one size and ends at the edge of the point it leads to.
- Pressing a problem in the flow editor while the inspector is folded brings its node into view beside the inspector.
- The Focus mode button no longer shows in a window narrower than 768 pixels, where it changes nothing.
- The header's buttons no longer cover the one that opens or folds the sidebar in windows of 640 to 1024 pixels. They did so most of all while a migration was pending, and the page scrolled sideways. In a window narrower than 1280 pixels, Assistant now shows its icon alone, with its name on hover, and a pending migration shows its count.
- The privacy pages say that the required checks and the list of roles also decide who can erase their own account. They named only the export, although the engine has applied both to an erasure since 0.58.0.
- The hint for a SAML provider's attribute mapping gives the order the form saves, `field=claim`, with an example. It showed the reverse, and sign-in ignored a mapping written that way.
- An import that skipped every row no longer reads as Every row imported. The history and the details of an import say how many rows it skipped, and an import that wrote nothing says so. With engines before 0.71.0, the Check step of a create-only import with a key field says that rows matching an existing entry are skipped and that it cannot say how many.
- The question before a tenant is deleted says that its media files are deleted too, and that other files, such as backups, exports and audit log archives, stay in your storage until you remove them. It said every stored file stays, but engines since 0.58.0 delete the media files.

### Removed

- Releases are no longer published as `ghcr.io/lyeve-labs/lyeve-admin`. The tags already published under that name stay, but no new ones arrive. Pull `ghcr.io/lyeve-labs/lyeve-console` to keep updating.
- The console no longer reads `ADMIN_CONSOLE_KEY`. Set `LYEVE_CONSOLE_KEY` to the same value as `LYEVE_CONSOLE_KEY` on the engine. A console with only the old name set signs no engine requests, so the engine counts sign-in attempts against the console rather than each person.

## [0.36.0] - 2026-12-28

### Added

- The Users page marks an account that is waiting for approval: one created by a first sign-in through an identity provider that granted it no role. Approve opens the roles drawer, saves the roles you choose and then enables the account, so an account is never enabled without a role. The page reads every waiting account, past the first 200. Marking needs the sign-in plugin release that lists held accounts. Until the engine carries it, no account is marked and an account with no role offers no approval.

### Changed

- The console runs on version 0.73.1 of its component kit. A file field shows the file you chose with a Remove button, a file dropped on it is sent with its form, and a drop of a file type the field does not accept says which file was left out. The import wizard's hint shows the chosen file's size against the 50 MB limit, and the configuration sync no longer lists the bundle's file name a second time.
- The flow editor opens full screen on a window 768 pixels wide or more, with the console's sidebar and header put away. Exit focus mode in its toolbar brings them back, and the console remembers that choice. While they are away, the button's hint and the editor's Shortcuts list name the keys that open Go to: Ctrl+K, or Cmd+K on a Mac.
- The media library has one Upload button, and the library itself takes dropped files: its empty state, or an outline over the grid while files are dragged in.
- Each control on the security page shows its description with the fix under it, and no longer prints the engine's diagnostic line.

### Fixed

- The flow editor keeps its canvas usable while the assistant is open beside it. When the assistant leaves too little room beside it, the palette and the inspector open over the canvas from the toolbar, where they used to squeeze it to as little as 86 pixels. The whole flow is fitted and centered again when the assistant opens or closes, unless you have a node selected. That node stays in view at your zoom.
- An OAuth provider form sends default roles only when an administrator sets them. A new provider no longer sends the editor role when the field is left empty, an edit sends the roles only when they change, and a cleared field sends an empty list. Storing a provider with no default roles, removing the saved roles on an empty list and showing an empty field for them need the sign-in plugin's next release, which no engine carries yet.
- A PII masking rule's dry run keeps the sample, so you can change the pattern and run it again without pasting the sample again.
- The docs links in the What's new panel are underlined, so they can be found without telling their color from the text around them.
- The webhook delivery history and the dead letter queue fit their drawers on a laptop screen. Long errors, webhook names and times wrap, the dead letter queue shows the whole last error, and the attempt count sits under each entry's status. The queue's Replay, Dismiss and Delete buttons show their icons, which a squeezed column had drawn a pixel wide.
- Counts in the lists, totals and tables of the audit log, logs, captures, profiler, memory, rate limits, live counters and experiments pages print with a thousands separator.
- Links inside a sentence are underlined at rest, so color alone no longer marks them.
- The log tail adds each new line at the bottom of a box of fixed height, so the page no longer shifts, and a reader who scrolled up stays on the line they read.
- On a phone, a dashboard attention message wraps instead of being cut off, and the whole row is the link.
- The example calls on the recommendations page scroll with a keyboard.
- A media thumbnail of an image nobody described carries an empty alt, so a screen reader no longer announces it by its address.

## [0.35.2] - 2026-12-24

### Changed

- A review definition's stages are put in order the way every other list in the console is: drag the handle beside a stage's title, choose Move up or Move down from the handle's menu, or press Alt with an arrow key. The up and down arrows are gone, a trash button removes a stage, and the button below the stages reads Add stage.

### Fixed

- A switch that is on draws its knob in a color that stands out from the filled track in both themes. In the light theme the knob was nearly black on the teal fill.

## [0.35.1] - 2026-12-23

### Fixed

- A preset you paste or choose in the schema builder that is larger than 1 MB is refused under the field it came from, where the request size limit replaced the page with the error page. A paste just under 1 MB failed the same way and now imports.

## [0.35.0] - 2026-12-23

### Added

- The schema builder's preset import takes a preset you paste as well as a file, because some places hand out presets only through a copy button. A chosen file still wins over a paste, a paste is held to the same 1 MB limit as a file, and a refusal shows under the field the preset came from. The button reads Import.

### Changed

- Creating an API key, creating a SCIM connection or rotating its token, deleting a tenant, creating a super admin or granting the role, and setting another account's password ask you to confirm who you are. You answer with the current code from your authenticator app, or with your password when your account has no two-factor authentication, and a wrong answer shows its refusal on that field. Engine 0.69.0 refuses these writes without the answer, and an older engine refuses the answer on the API key and SCIM writes, so upgrade the engine to 0.69.0 before the console or with it.
- The page finder that Ctrl+K opens is called Go to, and its empty state and result count speak of pages. It shared the name Search with the Search page it lists. The console runs on version 0.71.0 of its component kit, which opens the finder faster on a large menu.
- The entry editor, the content and schema pages, the reviews list and the dashboard ask the engine for counts and names directly, in one or a few small reads, where each fetched whole records to count them. Each screen draws the same picture as before.

### Fixed

- When a publish, unpublish or delete of selected entries fails on an entry someone deleted in the meantime, the alert says that entry is no longer in the list instead of calling it still selected. Only the failed entries the list still shows stay selected, and when none does, focus moves to the list instead of the page.
- The reviewer picker on an entry offers only the accounts of the entry's own tenant. A super admin saw every account on the engine, and a review handed to another tenant's account failed to start.

### Security

- Only the sign-in page trusts the CAPTCHA providers' script, frame, style and connection origins in its Content-Security-Policy. Every other page leaves them out, and entering or leaving sign-in loads a fresh page, so each page runs under the policy it needs.

## [0.34.0] - 2026-12-22

### Added

- The schema builder sets every key of the field catalog. A text field takes a list of options, one value a line, under its help text. The slug type builds a new entry's slug from a text, email or url field you choose. A Read-only box keeps a field's value from changing after the entry is created, and is off for a relation. A json field lists the fields of the object it holds, three levels deep at most, and Repeatable makes it hold a list of them. Indexes over two or more fields, unique or not, sit under the fields, and you move their fields into the order the index keys them. Each key needs an engine that knows it.
- The builder checks these keys as you type, with the rules the engine applies when you save. When the engine refuses a save anyway, its reason shows on the control it names, a field inside a json field included, and focus moves there.
- The entry form follows the same keys. A text field with options is a choice of them, and a value stored before the options were set stays selected with a note to choose one. A slug field shows the format the engine takes, and on a new entry it says an empty slug is built from its source and does not ask for one. A Read-only field is editable on a new entry and shown disabled with its reason once it holds a value, and a save sends it back as stored. A json field with fields is a form of them, and with Repeatable a list of such forms you add to, remove from and put in order, three levels deep at most. Undo brings back an item you removed, and a value holding a key that is not one of the fields opens as JSON so you can remove it. A refusal of a value inside one, such as the sku of the third line, shows on that control.
- The content list selects entries one at a time or a page at a time, and publishes, unpublishes or deletes them together. Each entry that fails is named with its reason and stays selected, so trying again takes one press.
- After you publish entries selected in the content list, the toast offers Undo, which puts back the status each entry had before. An entry whose status someone changed in the meantime is left as it is, and an alert lists each entry Undo could not put back with the reason. When some entries fail to publish, the alert lists them and there is no Undo. An unpublish offers no Undo. A delete still asks first and has no Undo, because a deleted entry cannot be brought back.
- A media upload lists every file with its state and takes files dropped on the page. It keeps going past a file that fails, and offers Retry on a file the engine refused. A file whose upload could not be confirmed asks you to check the library instead, so it is never stored twice.
- A Search button in the header, or Ctrl+K (Cmd+K on a Mac), opens a search over every page the sidebar lists for you, grouped by its section. Type part of a page's name, or another word it is known by, and press Enter to go there. Ctrl+K inside a rich text editor or a field with its own shortcut keeps its meaning there.
- The usage row on the AI providers screen covers the last 30 days and names its period. A choice of 7, 30 or 90 days sits beside it and stays in the address, so a reload or a shared link shows the same period. This needs the AI plugin's next release, and with an earlier one the row reads All time and offers no choice.

### Changed

- The console runs on version 0.70.0 of its component kit. A warning or a failure, in a toast or a banner, stays until you dismiss it, and a screen reader announces it at once. The page behind a drawer or a dialog is dimmed and no longer blurred, so typing in one stays quick in a remote desktop session. A list's search field keeps its width when the filters fill the row, and opening a set of tabs no longer lays out the whole page first. Buttons, checkboxes and menus answer a click without a stall, and Escape in the app frame closes what it should.
- Changing a field's type clears the keys the new type cannot carry: the options of a text field, the source of a slug, the format of a rich_text field, the fields and Repeatable of a json field, and a default the new type refuses. The row then says the default was removed, and a default the new type takes stays. A url, uid, date or datetime default stays only in a form the new type stores, such as a full https address or a date written 2026-12-17. Before, a json field changed to another type kept its fields, and every save was refused with nothing on screen to clear them.
- Renaming a field follows it into the slugs built from it and the indexes that name it once you leave its name, and removing a field takes it out of them.
- Sign-in, setup, password reset and magic links allow 10 attempts a minute from one address, and no setting changes that. The console no longer reads `RATE_LIMIT_AUTH_WINDOW_MS` or `RATE_LIMIT_AUTH_MAX_ATTEMPTS`, so a deployment that set them gets the shipped limit. Behind a proxy, set `ADDRESS_HEADER` so each visitor is counted from their own address.
- Opening a content type in the schema builder is faster. The fields that fill the window draw at once and the rest draw just after, below what is already on screen, so nothing moves. Switching from one content type to another is as quick, because the fields of the type before leave at once instead of each fading out.
- The API reference and the configuration page open faster from the sidebar. The rows that fill the window draw first and the rest follow just after. A full page load still draws every row.
- The dashboard shows its figures without waiting for the lists under What changed. Each list loads after the page appears, behind placeholder rows of its final size, so nothing moves when it arrives. A list that fails, or does not arrive within 20 seconds, says so and offers to try again.
- The entry list, the review queue, the users list and the import and export screens read less from the engine. A filter, sort or page turn on the entry list and each poll of a running import or export no longer reload the rest of the page. A link in the entry list now shows its title even when the linked entry sits far down its content type.
- The flow canvas deletes a node at once and offers Undo with its key. The canvas describes its keyboard keys to a screen reader and names each note by what it says.
- AI costs and prices show in US dollars with at least two decimals and no trailing zeros, so a call reads $0.01 rather than $0.010000. An amount below a cent keeps the decimals it needs and never reads as $0.00.
- An import whose rows were deleted after the retention period no longer offers Roll back, its rows or the rejected rows download, and says why. This needs the bulk import plugin's next release.
- The image ships its server build minified, without comments or source file markers.

### Fixed

- A drawer or a dialog that holds a form asks "Discard your unsaved changes?" before Escape, a click beside it or its close button drops what you typed. A form you changed and then put back as it was closes without asking, and so does one you just saved. The import wizard asks once you have chosen a source.
- Publish and Unpublish on an entry keep the changes you typed. The entry editor, the new entry form and the longer settings and drawer forms ask before a link, Back or a reload drops unsaved changes.
- The rich text field is one textbox named by its label, and the release links beside an entry are underlined, so a screen reader and a reader who cannot tell colors apart find both.
- Saving an entry sends a datetime you did not change exactly as stored. Before, it went back cut to milliseconds, so an unrelated save lost the microseconds it held, and an entry with a read-only datetime that held them could not be saved at all.
- An entry whose json field is empty saves again. Text in that field that is not JSON is still refused on its control.
- An editor no longer sees Publish on a draft entry, because only an admin or a super admin may publish. The page tells the editor who can publish instead.
- A picker in a schema builder field row, such as the field type, now takes the arrow keys, Enter and Escape, so a keyboard can choose from it.
- A keyboard reaches the table in the schema builder's guide to relations, which scrolls sideways on a narrow screen.
- With many problems in a short window, the flow problems menu stays inside the window and its list scrolls.
- The open content type in the schema builder's list draws its field count and table name with enough contrast to read against its highlight, in the light and dark themes.

### Security

- Every answer to a signed-in request is marked private and not to be stored. After you sign out, Back no longer shows the last signed-in page, such as one holding a new API key, and a page the browser restores from its cache sends you to sign in.
- The image runs on Alpine 3.25, the release its Node base uses, so its busybox carries no known fixable high or critical advisory on either architecture.

## [0.33.1] - 2026-12-19

### Security

- The image builds and runs on Node 26.15.1. It fixes CVE-2026-143945, a critical flaw in JSON parsing that a crafted request could use to run code, and takes in the November and December Node.js security releases, which close 32 more vulnerabilities in HTTP, TLS, crypto, networking, file handling, compression and the permission model. CI tests on the same version.

## [0.33.0] - 2026-12-16

### Added

- The assistant panel drafts and explains flows. While a flow is open and your role may edit it, the panel reads the flow on the canvas, saved or not, with the selected node and the editor's problems. A flow past 256 KiB is left out, the prompt goes without it, and the panel says so. A draft arrives as a card titled with its node count, with Put on canvas, Discard and a toggle that shows its YAML. Put on canvas places the draft as one undo step and saves nothing until you save the flow. It stays off while a problem remains, while the draft could not be read, or once the flow it was asked about is no longer open. A problem in the draft that names a node selects that node. The card offers Ctrl+Z to take the draft back, and says to save the flow to keep it.
- The node button in the flow inspector and the problems menu open the assistant panel with a question about that node or problem added after anything you already typed, without sending it, and focus goes to the message box.
- What's new in the console header lists what shipped in each engine and console release, newest first, with links to the docs for each change and to the full changelog on lyeve.com. A dot marks it until you open a release you have not seen. The notes come with the console, so opening them contacts no server. A console with a custom brand shows no What's new. On a phone the header keeps its room for the page title, so What's new moves into the account menu with its dot on your avatar, and the theme is set under Account and appearance.

### Changed

- The flow editor's Assistant tab is gone, and the assistant panel does its work on the flow screen. The panel's flow drafts need engine 0.67.0. An older engine refuses every prompt sent while a flow is open, so upgrade the engine before or with the console.
- Below the large breakpoint, where the assistant panel covers the flow editor, Put on canvas closes the panel and hands focus to the canvas, or to the list editor's first row. Docked beside the editor, the panel stays open and focus stays in the message box.
- In a console built without the visual flow editor, the flow outline now has Undo and Redo, and Ctrl+Z takes back a draft put there.

### Fixed

- Creating a user whose email address the engine refuses marks the email field, and an account the engine refuses for naming no role says so on the form. Both read as a password policy failure on the password field.

## [0.32.0] - 2026-12-15

### Added

- A published flow has a Run button in the editor toolbar. It runs the published version once, for real, with the trigger input on the Test tab, after a confirmation that says every node acts. Run again in the run viewer now appears only after a test run, because it repeats a test of the draft.
- A schedule trigger says when it runs in plain words and when it runs next, in the trigger's time zone, and the next run moves forward each minute while the editor is open. The next run follows the engine's rules for clock changes, day fields and schedule shortcuts, so a time the clocks skip moves to the next day and a repeated autumn hour runs at both instants.
- The flow inspector shows the selected node's id and description in its header, lists the upstream outputs the node can read in an expression, and shows the engine's validation warnings for the node, such as a redirect to a host the flow may not use.
- Each card in the flow template gallery lists the datasources, variables and secret variables its template needs, each with a link to the page that sets it up.
- Table settings in the schema builder turn on draft and publish for a content type. Entries already saved stay published. Once a saved content type has it, the box stays on, because turning it off would serve every draft.
- New content type on the dashboard opens the schema builder on a blank content type, and a reload no longer opens a blank one again. While your content types hold no entries, the dashboard points to two next steps: add an entry, and read your content through the API.
- Each field in the schema builder carries one line on what its type holds, and a new content type shows the API path it will answer on as you type its machine name.
- The new entry form says that a new entry starts as a draft, which you publish from its page. The entry page shows the entry's content API address with a copy button.
- The user form names each built-in role in words with one line on what it can do, and says that only an admin or a super admin can open Content and Media. It also offers the custom roles your permission rules name, and saving an account no longer drops a custom role it holds.
- The user form says that a new account gets no email, and the success message names the address the person signs in at, with their tenant filled in when it is not the default one.

### Changed

- The flow screens use the trigger names the trigger picker shows, such as API request and Schedule, and write every status as a word in sentence case. A published flow reads Published on the toolbar, the list, its filter, the run viewer and the Runs tab.
- The run viewer names each step by its node's name, with the node id beneath it, and so does a failed run.
- The flow list's empty state and the Guide say what a flow does in plain words. The Guide explains item, index and toJSON, the expression hint gives an example, node settings use sentence case labels, and the flow slug hint states the characters the engine accepts.
- A feature your license does not include says so in those words across the console, where it said the feature was not enabled on this engine. A signed-out page names this engine's license instead of yours, a plugin outside the license reads Not included in your license, and a plugin withheld from a tenant reads as turned off for it.
- A locked feature or a full limit always offers a way on. An admin or a super admin on an engine with a license module gets a link to the license page, and anyone else is told to ask a super admin. A full limit states the limit, where a full datasource list read as a license refusal.
- In the flow editor and the flow list, a license refusal names the refused nodes as the canvas shows them, and the palette, the trigger picker, trigger options, templates and the refusal heading all say Not included in your license. The license page link shows only to a reader who can open it.

### Fixed

- A console that reaches the engine through its own public address, as the Kubernetes guide sets it up, can finish setup and sign in again. The console sent those calls back to itself instead of on to the engine, so setup said the engine could not be reached and sign-in failed.
- The quotas and usage page lists each tenant's API calls, storage and bandwidth for this month, whether or not the tenant has a quota. A tenant with no quota showed no usage, and an admin whose tenant had no quota saw none at all.
- A quota saved with a blank grace period gets the default of 24 hours, and a new quota opens at 24 hours, where both stored 0 and blocked a tenant the moment it went over a hard limit. A 0 you type still saves as 0.
- A test run of a flow with a content trigger starts its sample from the content type and event the trigger names.
- A curl request copied from the API reference or the schema builder runs as pasted. The credential now expands in the shell, an API key goes in the X-API-Key header the content API reads, and the request names the console's own address.
- The API keys drawer and the API access table say that a viewer or editor key can use only the content types a permission rule allows, where the table marked those roles as reading and writing without a rule. The schema builder says that an editor key also needs a rule to write.
- The media library states the default upload limit, and a file over a limit gets a sentence that names the file and the limit, where it showed raw text or a bare refusal. The file picker no longer offers SVG files, which every upload refuses.
- A refused sign-in says that sign-in pauses for a while after several failed attempts, also when it asks for a security check, so a locked-out person stops retrying a correct password. The forgot password confirmation adds that a super admin can set a new password when no email arrives.

## [0.31.0] - 2026-12-14

### Added

- A relation field searches the whole related content type as you type once that content type holds more entries than the field shows. This covers a relation to one entry, a relation to many entries, and the content list's filter that compares a relation to one entry. A search that a newer one replaced is dropped, a failed search says so and offers the first page again, and an entry chosen from the results keeps its title. The note that says how many entries the field shows and the Entry ID box stay.

### Changed

- The console runs on version 0.67.0 of its component kit. Every list draws the kit's toolbar, so on a phone a wide row of filters scrolls inside itself and the page never scrolls sideways. The script that picks the light or dark theme before the first paint and the bar shown while a page loads also come from the kit.

### Fixed

- Signing out says so when the engine could not end the session, and offers to try again. Only an answer that the session is already over signs you out, so a failed sign out no longer leaves a working session behind the sign-in page. The session cookies stay on a failure, because the engine needs them to end the session.
- The webhook form offers only the events sent after an entry is created, updated or deleted. A webhook saved with one of the before events it also offered never fired.

### Security

- The content security policy refuses every style element and allows inline style attributes only, so a style element injected into a page no longer applies. The rich text editor's base rules moved into the console's stylesheet, and the email template preview loads in its frame from its own address under a sandboxed policy that allows the template's styles.

## [0.30.0] - 2026-12-10

### Changed

- The rate limit screens say that a tenant's own limit replaces the global limit and the engine's per-address limit for that tenant's requests, and that it can never be higher than the engine limit, where they said it applied beside the global limit and could only make it stricter. The engine limits section says that health checks are never limited, and the badge for a per-tenant engine limit is gone. This needs engine 0.65.0.
- Opening a tenant reads its super admins in one request, where it read every account on the engine in pages of 200, which took about a second on a large install.
- The relation pickers on an entry, the new entry form and a content list read the first 50 entries of each related content type, where they read up to 500 with their full contents. A relation the entry already holds still shows its title when it falls past those 50. When a related content type has more entries than the picker shows, the picker says so and accepts the ID of any other entry.

### Fixed

- The tenant limit page states the engine's limit as the limit a tenant with no limit of its own runs on and the most its own limit can be, and a new tenant limit starts at it. Where the engine sets no limit, the page says a tenant limit applies as you set it. Against an engine older than 0.65.0, the page reads the global limit as before.
- On an install with no content type and no rule naming admin, a screen reader hears that admin is allowed every action on every content type and flow, as the bar on the Permissions screen draws it and the engine decides, where it heard that admin could use no content type. The summary of each role says it is allowed or denied an action, as the sentence for each rule does.
- Finishing two-factor setup and creating a server key for a site announce their success message to a screen reader when it appears, and the message stays above the codes or the key to copy.
- A failed export of content types or of an AI transcript shows its reason on the page, where the browser listed a failed download and the page said nothing. An ended session leads to sign in, a server error shows the console's own sentence, and a redirect counts as a failure instead of being saved as a file.
- Every form shows its button as busy while its post is in flight and refuses a second click until the answer arrives, so a double click no longer sends a write twice, as a double Publish did. In a list, only the row that posted shows it.
- The read-only notice in the schema builder reads "Only an admin or a super admin can change content types.", where it named a role by its internal identifier.

## [0.29.1] - 2026-12-07

### Fixed

- At phone width the header no longer makes a page scroll sideways when its section name and actions together are wider than the screen, as on Tenants at 390 pixels. The section name truncates again. This comes with ui-kit 0.65.1.
- After too many sign-in attempts, the sign-in page names how long to wait before trying again, read from the engine's answer, where it only said to try again in a moment. Against engine 0.63.2, a licensed install's block on an address and account pair still reads as locked for a while, because only engine 0.64.0 states that wait.

## [0.29.0] - 2026-12-03

### Added

- A new MCP server page under Settings turns the server on or off for the tenant, shows the content and admin addresses an agent connects to, and lists the connected agents with their first and last use. Disconnect asks first, a disconnected agent stays listed with a Disconnected badge and an Allow button, and it no longer counts toward the agent limit. Where the engine sends them, the page also chooses which roles may connect a new agent with their own sign-in, and whether a disconnected agent is kept out. API keys and super admins can always connect. The page is listed only while the engine runs the MCP plugin, which engine 0.63.0 adds to every install.
- The AI providers page shows the provider limit and its upgrade link when the AI plugin states one, and a provider added past the limit shows the plugin's refusal with its numbers and link. The AI settings page shows the reason the plugin gives when the transcript retention is fixed. Engine 0.63.0 runs the AI plugin on every install, with one provider and 30 days of transcripts without the AI license.
- The API key form offers an API reference group with a Read choice, so a key can be made for an AI agent that reads the engine's API reference. The group that grants MCP access reads MCP.
- The presets drawer on the content types page imports a JSON or YAML preset file and creates its content types once, without saving the preset. A conflict or an unreadable file shows on the file field in the engine's words. This needs engine 0.63.0.
- The entry list of each content type takes several filter conditions, with the operators each field's type allows, a text search, sortable column headers and a choice of columns. The engine applies them to the whole content type, not only the page on screen. The view lives in the address, so a link opens the same list, and the browser remembers the last view of each content type. This needs engine 0.63.0.
- The entry list filters on the fields of related entries, such as the posts whose author is named Ann or whose tags include one with the slug go, through up to two relations. The field choice lists the content type's own fields first, then each relation's fields under the relation's name. This needs engine 0.63.0.
- When two belongs_to fields on the target point back at a has_one or has_many, the schema builder offers a Key field picker to choose the one the relation reads. With one field pointing back, the key stays automatic. Engine 0.63.0 reads the relation by the chosen field.
- Every content screen follows the content access rules. The entry list leaves out the fields a role may not read from its columns, filters and sort, and offers New entry and Delete only where the rules allow them. The editor leaves hidden fields out of the form and shows an entry read-only without update, with no Save, Publish, Restore or release controls, and the translations panel does the same. The content index offers New entry only with create, and shows no count for a type the role cannot read. A role that may create entries it cannot read stays on a cleared form after a save. This needs engine 0.63.0, and an older engine keeps deciding on its own, as before.
- The Builder settings page has a Server keys card. It lists each builder site with whether it has a server key, and Create server key makes an API key that reads the site's pages, sections, themes, stylesheet and refused form posts, binds it to the site and shows it once. A new key moves the refused form posts to itself, and the site's previous server key keeps working until you delete it on the API keys page, so a site's server can be deployed with the new key first. On the API keys page, a site's server key carries a "Server key of" badge with the site's name. This needs engine 0.63.0.
- The forms card on the Builder settings page can be opened directly at `#forms`, so a builder can link a person straight to Set up form submissions.
- Where forms can send, on the Builder settings page, has a Static sites field. An administrator chooses up to 50 builder sites whose forms post from their static files, without a form signing key. A site whose last production build signs its forms cannot be chosen. A content type with a unique field of its own is not offered as a place forms can send. This needs engine 0.63.0.
- The Builder settings page has a Previous form signing key card. After a production build replaces a site's form signing key, forms on pages opened before it keep working for an hour. An administrator chooses the site and revokes that previous key at once, for a key that leaked. The page says when a site has no previous key to revoke, and an engine whose builder plugin predates this says it needs a newer version of the plugin. This needs engine 0.63.0.
- The data export list filters its jobs by status. The status stays in the address, so a reload and the pager keep it.
- The assistant panel, the flow editor's assistant and the five AI pages carry a Beta badge beside their name.

### Changed

- The search and filters on the users, the admin tokens, the event log, the slow query log, the idempotency keys, the unmasked PII reads, the experiments, the trusted devices, the SAML providers, the SCIM connections, the data exports, the tenants, the tenant quotas, the scheduled jobs, the webhooks, the incoming webhooks, the API keys and the synthetic probes find a match anywhere in the list, where they narrowed only the page on screen. A match past the first page shows on the first page with the count the engine states, and the search and filter stay in the address, so the pager, a reload and a shared link keep them. A search longer than 200 characters is cut to its first 200, and a status filter keeps the page size the reader chose. The engine applies these searches from release 0.63.0.
- The Permissions screen shows that admin may use every content type and flow until a rule names admin there, with a mark, a badge and a warning in the rule drawer, as engine 0.63.0 decides. The screen is titled Permissions, as the menu names it.
- A list whose filters match nothing reads "No" and the things "match these filters", with a Clear filters button. The searches that still cover only the page on screen say so in their label and placeholder.
- The console says content type where a message meant one content type, in the schema builder, the relation editor, the presets and import drawers, the canvas, a flow node's content type picker and the flow event trigger. The Schema builder, the Schema canvas and the GraphQL schema keep the word.
- A limit notice is headed "Limit reached for" and the feature's name, and no longer calls a limit that counts inside one tenant an engine limit. A save confirmation names the thing first, such as "Acme saved." and "Request approved.". Every choice opens with Choose, every locked notice calls the server the engine, a refused page reads No access in its heading as in its tab, and a sign-in button reads "Sign in with Google" in sentence case.
- The sidebar's collapsed or expanded state is drawn by the server, so a page no longer loads expanded and then collapses.
- With revision history open, the entry and the history stack one above the other on a phone, where the form had about 80 pixels left at 390 pixels wide.
- A server failure page leads with the console's own sentence and how to try again, where it hid that sentence behind a disclosure.
- The accent color on the customization page is a color field that draws the color it holds and refuses text that is no color. A tenant row enables and disables the tenant through a power button named for its action.
- Rotate signing secret on a webhook asks first, names the webhook and says what its receivers must change, because the old secret stops verifying at once.
- Rows that are added or removed in lists, the schema builder, a role's rules and a flow node's tables fade in and out while the rows beside them move. Results, details and dependent fields open and close in place, the revision history slides open beside an entry, the steps of setup and two-factor setup fade into each other, a zoom step in the image viewer eases, traffic, cost and response mix bars move to their new value, and the live log tail fades new rows in while keeping the row being read in place.
- The console takes ui-kit 0.61.2, 0.63.1 and 0.64.0. The pager summary opens in sentence case, a disabled or loading control keeps its resting color under the pointer, a check mark and a chip grow and fade in, and alerts, form messages, the header bar and split panes open and close without making the page jump.
- The console takes ui-kit 0.62.0. A ghost button that is switched on, such as Node palette, Inspector and Focus mode in the flow toolbar and the lock on a resizable side panel, shows it with the hover fill and a stronger border.
- The console takes ui-kit 0.61.0. On the sidebar's icon rail each entry is a 40px square centered in the rail with a 16px icon, the size it has beside a label, and the current page is the same square filled evenly. The rail draws no scroll bar, the mark is centered above the entries, and the column no longer runs under the sidebar's edge.
- The console runs on SvelteKit 3 and its Node adapter 6, because SvelteKit 2 carries a denial of service advisory, GHSA-3r8g-jcqq-3p5j, that only SvelteKit 3 fixes. The server reads `ORIGIN`, `PORT`, `BODY_SIZE_LIMIT`, `ADDRESS_HEADER` and `XFF_DEPTH` as before.
- The container image is 24 MB smaller unpacked and 5.6 MB smaller to download.

### Fixed

- A rich text field stored in the document format opens with its text in the entry editor and shows its text on the entry list, where the editor opened empty, the list showed [object Object] and a save replaced the stored document with only what was typed. A save sends the stored document back when its text was not edited. The document format needs engine 0.63.0.
- Saving an entry keeps its many_to_many links. The editor opened each many_to_many picker empty, so the save deleted every link. A field whose links could not be read says so, and the save leaves its links as they are.
- The entry editor shows the entries a has_one or has_many resolves to, where every one read as empty. A has_many lists the first 20 with a link to the rest, and a has_one shows the newest entry, as the API serves it. A relation whose key cannot be read asks for an administrator to fix it in the schema builder, and the entry list no longer offers to filter on one.
- The schema builder keeps its field list visible in Chromium when a relation warning appears, so the control that fixes the relation can be reached.
- A refused entry or new entry shows the content type as its title, in the page and in the tab, with the way back to content, where it fell through to the generic error page.
- Saving or creating an entry returns to the entry list with its view, search and page. Changing a scheduled job, pruning the audit log, deleting a flow and canceling a confirmation also return to the list as the reader left it.
- The audit log no longer comes back empty when the search names the action already selected.
- The AI transcripts list offers all seven kinds of transcript the AI plugin records, where it offered four.
- The Mention picker lists the people of the entry's tenant, where it read the first 200 accounts of the whole instance and could miss a later tenant's people.
- An account that cannot sign in by email, such as a super admin outside every tenant, is offered the password form, where every new link said the link had expired.
- A signed-out page shows the brand, logo and tab icon of the host it was opened on, where a session that ended in another tenant could leave that tenant's name and a broken logo on the sign-in page.
- A flow import onto a slug another flow holds shows the conflict at a new slug field, with a button that switches the drawer to replacing that flow's draft. A flow or preset import that meets a server failure reloads the list and says to check it before trying again.
- The live log tail keeps the entries that arrive while it is paused and adds them on resume, cuts each message at 2,000 characters, labels its keyword box and names its columns. Pause keeps one name and reports its pressed state.
- Restore on an entry asks first when the form holds unsaved edits, shows its progress and confirms the revision it restored.
- Rebuild index, List models, Check, Replay, Prune, Test webhook and the CPU profile download show their progress while they run. A webhook delivery's error and a retry's result show in full on the row.
- A failed read of the comments, releases, review bar, flow templates, a custom page's content block or a dashboard widget shows as a failure with a way to try again, where it read as a note or an empty list. A dashboard tile that could not be read shows the no-value mark, and the Right now band offers one Try again.
- A partial subject export warns that some plugins could not export the subject's data before it offers the download. A held, partial or incomplete erasure outcome can be dismissed.
- A screen reader hears a device approval or denial, the waits in setup, data export and import, a pattern test, a config sync dry run that changes nothing and applied migrations.
- A device approval or denial that meets an outage says to check whether the device was signed in, where it said nothing changed.
- The account page names each role in words, as the account menu does, and offers two-factor authentication only while the MFA plugin runs.
- A planned column's name in the schema builder and a focused resize handle take the full brand color, where they missed the contrast the text and a focus indicator need.
- The flow editor fits the canvas once focus mode has finished moving the sidebar and header, so the flow sits centered.

### Security

- The builder returns a refused form post only to the server key of the site that collected it, from engine 0.63.0. Upgrading: a site whose server reads refused posts with any other API key stops getting them back, and its forms no longer show what a visitor typed after a refused post. Create a server key for the site on the Builder settings page, set it as `LYEVE_API_KEY` on the site's server and deploy.

## [0.28.0] - 2026-11-11

### Added

- The Goroutine engine tab shows a super admin how the engine uses its CPU, memory and database: the CPU threads, the soft memory limit, the GC target and the database pool, each with where its value came from. Where tuning is enabled, the values can be changed, started from a one-server or several-replica preset, and checked against recommendations for the machine and the database. On an engine that does not serve these settings, the panel says they are not included in this build.
- Each field in the schema builder takes help text and a No AI mark. The entry form shows a field's help text under it, and the assistant never reads or fills a field marked No AI or private. A relation picker shows you each entry's name, and the assistant reads a name only from a field the related content type leaves unmarked, or a short id.
- An assistant panel opens from the header on every console page, for every signed-in role. It reads the page and the open form, offers values for the form as suggestions you accept or reject, and shows any other change in full, which runs only when you run it, with your own session.
- The AI settings page has the tenant's switch for the assistant, on by default.

### Changed

- The Goroutine engine tab says tuning changes reach every replica and stay after a restart, as they do on an engine that serves the runtime settings.
- A saved content type in the schema builder opens on tabs named Definition, API and History, with History for a super admin only. Its routes and its history sat in disclosures under the whole field list. A new content type has only its definition and shows no tabs. The History tab counts the changes waiting in its queue, and the history is read only while that tab is shown.
- The API key drawers lay out the hourly, daily and monthly request limits as one captioned row once the drawer is wide enough, and stack them below that, under a hint that says 0 means no limit and that a key over a limit gets a 429 with a Retry-After header until its hour, day or month ends in UTC.
- The console moves to ui-kit 0.58.0. Every button variant is one height at each size, and a medium button lines up with a text field. A list or calendar opened from a field stays inside the visible area and inside a panel's scrollbar, a segmented control in a narrow panel stacks its options instead of breaking a label across lines, and a number field's stepper at its bound keeps its frame. Focus rings and a focused field's border draw in the deeper brand color, the row the keyboard is on in a menu fills like a hovered row, the lists and calendars opened from a field draw a softer border, and scroll bars take the theme's colors. Secondary and outline buttons and select fields draw the same soft border as cards, and a select's border firms under the pointer.
- The focus rings the console draws itself, on the dashboard and settings tiles, the flow editor, the media library and the rich text field, use the kit's focus color, so they match the kit's controls and follow a tenant's accent color. The flow editor's problems list draws the same soft border as the kit's menus.
- The searches on the flows, flow variables, media, logs, content types and audit log lists, and the subject filter on AI transcripts, run as you type once you pause, and Enter still searches at once. The field keeps focus while the list changes, and its own clear button shows every row again. The Search buttons and the Clear links beside the field are gone. Where a list has filters beside the search, each one applies as you change it, and a list that matches nothing offers Clear filters.
- Searching the content types list narrows it and no longer opens a content type whose name the search matches. The content type picker on an entry list still opens one by name.
- The console moves to ui-kit 0.59.0, then 0.60.0 and 0.60.1. Every text field, select, date and time field, number field and search box rests on the same soft border as a card, firms under the pointer and turns to the focus color when focused, and a field focused through a part inside it keeps its focus border under the pointer. The chosen option of a segmented control is a brand-tinted fill with brand text, on a soft track. The rich text field and the code editor's line numbers follow the same borders. An empty checkbox, radio or toggle rests on a softer border that firms under the pointer, and a selected option card keeps its tint without a brand border. A focused field shows focus by its border alone in the focus color, with no second line inside it, and the rich text field and the code editor do the same. A field in error keeps its red border and marks focus with a red line inside it.
- The flow canvas and the schema canvas draw a keyboard focus ring around a node, a table and the canvas itself in the same focus color as the rest of the console, in place of the brighter brand color. The zoom controls, the minimap, a selected connection's delete control and the schema canvas toolbar rest on the softer border that cards use.

### Fixed

- The schema builder no longer scrolls the whole page, which slid its toolbar under the top bar. The labels kept for screen readers stay inside the editor's own scrolling area.
- The schema builder's field rows split by the width of the editor rather than the window, so a row in a narrow editor beside an open list no longer breaks apart.
- The flow editor's inspector keeps its header readable at every width. The side effects badge moved beside the node type, so the node's name no longer wraps word by word at the inspector's narrowest and the header stays inside its box.
- The flow editor offers only the fields the Fill fields with AI step can fill, so a flow no longer saves with a field the step refuses when it runs. A field an existing flow lists that the step cannot fill is marked as a problem, with a sentence that says why.

## [0.27.0] - 2026-11-11

### Added

- The schema builder offers integer and decimal field types. A decimal asks for its precision and scale within the bounds a decimal allows, and the save lists a change to either before it runs.
- Integer and decimal values are edited as text, so every digit shows and saves as typed and a decimal keeps its trailing zeros. A whole number past about nine quadrillion was rounded on every page and written back rounded. The entry editor, its history and the content list now keep every digit.

### Changed

- Crowded pages are split into tabs, one feature per tab with an address of its own: customization, request capture, reviews, search, rate limits, the profiler, the cache, tenant costs, PII masking, telemetry, API labs, GraphQL, imports and the goroutine engine and log tail. The sidebar marks the page while any of its tabs is open.
- The console moves to ui-kit 0.53.0. A failed copy says what to do next, and the buttons that step a number up or down name the field they change.
- One concept has one name on every screen. What a tenant defines with fields is a content type, a control that opens a choice says Choose, the settings groups once called Workspace and Instance are Tenant and Engine, and the server the console works against is the engine.
- A read that fails says what could not be loaded and offers Try again, such as "Could not load webhooks." An outage reads "The engine is unavailable, so this page did not load. You're still signed in, and nothing was changed."
- The console's sentences talk to the reader, with one wording for each situation. A delete confirms with what went, such as "clip.webm deleted.", and a refusal names the roles it admits.
- A message from the engine reaches the reader only when it is a refusal with an error code. A failure from a proxy in front of the engine, or any server error, gets the console's own sentence.
- The rich text editor asks for a link address in the console's own dialog instead of the browser's prompt. An empty address still removes the link.
- The Trusted devices page calls what it trusts a device on every line and puts Trust this device on the row of the device name field. Its hint says each browser counts as its own device. The Sign-in page sizes its days field for a number.

### Fixed

- A delete or any other write that asks first now asks when it is posted before the page has loaded or with scripts turned off. It ran at once with no question. The question shows above the page, with a button that sends the form again once you agree.
- The console explains both wordings of the engine's renamed refusals: a flow that uses a node type the engine does not have, and a license key exchange that is not set up. It recognized only the wording of engines released before the rename.
- A reader locked out of sign-in with no authenticator app, or where password reset or magic link sign-in is off, is told to ask a super admin. Only a super admin can restore their access.
- Removing a key and value row from a JSON field no longer moves the values typed in the rows below it.
- A measured time picks its unit after rounding, so 999.6 ms reads 1.00 s instead of 1000 ms.
- Pages the sidebar does not list, such as two-factor authentication, trusted devices and account settings, showed only Settings in the top bar. The top bar now names each by its own title under the section that holds it, and a tenant page missing from its menu reads Pages instead of the product name.
- The settings entry for trusted devices said a trusted browser skips the second sign-in step, which never happens. It now says trusting a device lowers its sign-in risk score.

## [0.26.0] - 2026-11-09

### Added

- The schema builder can mark a content type for public delivery, under Table settings, and mark any field but a system field private. A content type without draft and publish shows a warning when it is marked, because every entry of it is published and so served. A relation to a content type that is not public says it is left out of public delivery.
- The password reset page and the set-password drawer offer to remove the account's passkeys, checked by default, so a passkey added from a stolen session stops signing in. When any were removed, the confirmation says how many.
- Turning on two-factor authentication on a sign-in that is not recent asks for your password when the engine requires it, says when the password did not match, and offers to sign in again when the engine requires a fresh sign-in.

### Changed

- The console reads the key it signs engine requests with from `LYEVE_CONSOLE_KEY`, the same value as `LYEVE_CONSOLE_KEY` on the engine. `ADMIN_CONSOLE_KEY` still works for one more minor release and is read when the new name is unset or empty. Engine releases before the next minor read only `ADMIN_CONSOLE_KEY`, so keep that name on the engine until it moves.
- The console moves to ui-kit 0.52.0, which takes in the changes of 0.47.0 to 0.51.2 as well.
- Focus is drawn as the 2px brand outline with no glow.
- The primary button keeps one small shadow in every state.
- A hovered table row takes a neutral fill, so it no longer reads as a second head row.
- A nested sidebar row is drawn like a top-level row.
- The dark theme's surfaces, borders and hover fill are darker and a little bluer, so a card no longer reads violet, and a dark card carries no white wash.
- The sign-in pages sit on the same ink and faint cyan and violet light as the rest of the console.
- The account menu lists its entries as rows drawn like the sidebar's, and Sign out is a plain row under a divider instead of a red button.

### Fixed

- The account menu names your roles as people read them, such as super admin, instead of by their stored ids, such as `super_admin`.
- A page change replaces the page in one frame. A page left while it showed an alert or a banner stayed on screen above the new page until its exit ended.
- The sidebar opens the group of the page you move to, and shuts the group you left, in one frame. It slid them open and shut, so the rows under the pointer moved.
- The setup page refuses a return path that holds a control character or a space. A path made of a slash, a tab and a second slash read as an address on another site once the browser dropped the tab, so finishing setup could leave the console for that site.
- The console refuses to start when `ORIGIN` is https and `ADDRESS_HEADER` is unset. Behind such a proxy every visitor shared the proxy's address, so a few failed sign-ins from one visitor blocked sign-in, password reset, email links and setup for everyone.
- The console answers 413 to a request body over 1 MiB before any form action reads it. Before, anyone could make it parse up to 10 MiB per request without signing in. Configuration sync, the schema and flow imports, preset and template saves, and flow datasources and variables still take the larger bodies they need once the engine has confirmed the session.

### Upgrade notes

- A console served over https behind a proxy needs `ADDRESS_HEADER`, usually `x-forwarded-for`, and `XFF_DEPTH` set to the number of proxies, or it refuses to start.

## [0.25.0] - 2026-11-05

### Changed

- The app calls itself LyEve Console in its tab titles and wherever the product name shows. A tenant that set its own name keeps it. The retention note on the AI settings page and the security policy say the console where they said the admin console.
- The image is published as `ghcr.io/lyeve-labs/lyeve-console`, and the package is renamed `@lyeve/console`. Each 0.25 release is also copied, with the same tags and the same digest, to `ghcr.io/lyeve-labs/lyeve-admin`, so a compose file that names the old image keeps updating. A release candidate gets only its exact tag under both names.
- The console moves to ui-kit 0.46.0, which adds depth in the same colors. Cards, panels, stat tiles and tables sit on a soft shadow with a lit top edge and rounder corners, menus and dialogs float on deeper shadows, the main action carries a gradient and a resting glow, and every focus ring glows. A faint cyan and violet wash lights the top of each page. Nothing changes size, and forced colors and print drop every shadow, glow and gradient.
- The settings index, the dashboard's widget picker and the list rows in schema import and history, API key access, admin token grants, review stages, the locale fallback chain and the AI data note draw their boxes with the kit's card and panel, so they carry the same depth. The dashboard's linked tiles and the settings index draw their hover and focus rings on the card's corners, and the problems menu floats on the menu shadow.

### Upgrade notes

- Pull `ghcr.io/lyeve-labs/lyeve-console`. The old name receives every 0.25 release and stops at 0.26.0, and its published tags stay.

## [0.24.0] - 2026-11-04

### Changed

- The sign-in, password reset and email link pages ask for an organization only when the console runs with `SIGN_IN_ORGANIZATION` set to true, and the field is off by default. Before, they asked every visitor, although only a console that serves more than one organization on an address that names none needs it. While the field is off, the console neither fills it in from a link nor sends an organization it did not ask for.
- The New provider form for OAuth sign-in opens with Enabled off, as every other way of adding a provider creates it disabled. Before, saving the form as it opened put the provider on the sign-in page before anyone had tried its client id and secret. Editing a provider still shows its own setting.
- The console's failures, empty states, confirmations, hints and page descriptions are written to the reader in plain words, with one wording for each situation. Limits, defaults, warnings and what was or was not saved are kept, and a few notices that blamed the license or the build for a plugin that is only stopped now name the real cause.
- Sixteen field labels, buttons and section headings name the field or the action in plain words, such as "Publish at" where the label read "Goes out at", "Rehearse without publishing" where it read "Rehearse first, posting nothing" and "Endpoints" where it read "Where it answers". A script or a guide that finds these controls by their text needs the new names.
- The console moves to ui-kit 0.45.0. A tab strip is one stop in the tab order: Left and Right move between tabs, Home and End go to the ends, and Enter, Space or a click chooses one. Between the medium and large widths the sidebar rail opens only once the pointer rests on it, so a pointer crossing it no longer covers the control beside it. The scroll fade on tables and tab strips shows in the dark theme, a pager step with nowhere to go is a disabled button, the account menu has an accessible name on a phone, and a table row's hover ring fades in with its tint.

### Fixed

- After a sign-in by emailed link, OAuth or SAML, every change saves again. The engine opened such a session without the cookie that guards writes, so the console could read everything and every change was refused. The console now gives any signed-in browser that lacks that cookie one, which also repairs a session that is already open, and signing out clears it.
- Saving a new content type in the schema builder under a name that already exists no longer replaces that type. The builder sends a new type as a create only and says a content type of that name exists. Before, the fields the new type left out were queued for removal with their data.
- The schema builder refuses to save over a content type that changed since it was opened, such as one that had drafts turned on through the API, and offers to reload it. Before, the save wrote the older definition back and queued the status column for removal with every entry's status. Both schema builder fixes need the schema plugin release that reports versions. Against an engine that does not report them, saves behave as before.
- The entry editor fills its form from the entry's title and fields only, so a field shows and saves its own value. Before, a meta key that shared a name with a field showed the meta value in that field, and saving the entry wrote that value into the field.
- When the API refuses a save because of one key inside a JSON field, the content editor shows the message under that key's value, marks it invalid and moves focus there. Before, it printed the message under the field and marked nothing. When no row holds the named key, the message stays under the field and the field's first input points at it.
- Run now on a synthetic monitor waits a little past the longest the engine answers a request, and when no answer arrives it says the run goes on and its results appear in the list when it ends. Before, it gave up after 15 seconds and reported a failure for a run that was still going. A run refused because another run of the same probe is going is described in the console's own words.
- A failed migration apply is read out once in Firefox. The header's migration button always counts the pending migrations, and the message below it alone says what failed. Before, a screen reader heard the failure twice when focus returned to the button.
- The first-run setup page points to the line of the engine's startup output that holds the setup token, which works with engines before and after 0.58.0. Before, it pointed to a log line that newer engines no longer use for the token.

### Upgrade notes

- A console that serves several organizations on an address that names none needs `SIGN_IN_ORGANIZATION=true` after upgrading, or its sign-in pages stop asking for the organization.

## [0.23.0] - 2026-11-01

### Added

- A Privacy page under Settings, open to a tenant admin and a super admin, holds the tenant's privacy settings. It sets what an erasure does with the tenant's form submissions: decide for each submission, always clear the person's values, or always delete the submission. It also sets which sections a person may include in an export of their own data, and whether every role may export or only the roles ticked. Admins and super admins may always export.
- The Privacy requests page, which only a super admin opens, chooses what a person proves before exporting their own data: the password, a code from an authenticator app, a code sent by email, any of them or none. Every ticked step is required.
- These settings need the schema and analytics plugin releases that serve them. While a plugin serving a setting is stopped, the page says why, and a read that fails is drawn as a failure with a retry.
- The header's pending migration chip opens a dialog that lists each queued statement with its schema and marks every drop or clear as destroying data. Nothing runs until the reader confirms. Before, one click applied every queued statement, every tenant's queued column drops on shared tables included. If the queue changes after the dialog opens, the apply is refused and the dialog shows the new queue.

### Changed

- A new API key, a new user and a new tenant member start with the viewer role, and a user saved with no role ticked gets viewer. Before, each started as an editor. A key whose scopes name a content write without a writing role is refused on its Roles field, because the engine refuses that write whatever the scopes say.
- A new API key starts with schema discovery off. Before, every key made in the console could list the content types and their fields, because the box started ticked in a folded section.
- A real event replay asks first, naming the window and the run name. A rehearsal still runs straight away, and the form keeps its values, so a rehearsal and the run after it carry the same name.
- The sign-in page reads the engine's list of sign-in routes once to decide which recovery links and single sign-on providers to offer. Before, it sent each route a request the engine refused, and each refusal raised the failure rate on the dashboard. An engine without the list is asked the old way.
- The configuration page notes that a saved value for a setting the engine reads while starting applies at the next restart, and confirms the save with that sentence.
- Every icon, the browser tab included, is the same rounded tile, so the mark stays visible on a light tab under a dark system theme. The install manifest describes the app with the brand descriptor.
- The sidebar loads the code of each page it links to once the link is on screen, so a first visit to a page waits for its data alone.
- The flow page and the schema builder draw their editors in the browser only. Both load and draw as before.
- The console refuses to install on Node below 26.

### Fixed

- Behind a proxy that sends every `/api/` path to the engine, the audit log exports and the profiler's pprof exports download again. Their forms post to console paths now, where the engine used to answer 415.
- The SMTP provider form starts with its TLS switch off and labels it Implicit TLS, with a hint that names port 465 and says the connection upgrades with STARTTLS when it is off. Before, a provider saved with the defaults opened a TLS connection to port 587 and failed every send.
- The AI settings tab shows the stored transcript settings and their source. Before, it showed the 720 hour default after a saved change took effect.
- The AI provider form's Priority hint says a higher number is tried first, as the AI feature orders providers.
- The PII masking rule drawer shows its Create and Save buttons again, so New rule, Edit and Duplicate can save.
- The SAML New provider drawer offers the provider templates in a Start from select, and choosing one fills the NameID format, the attribute mapping, the encryption switch and any URL the template names. Choosing None or another template clears the last template's settings.
- The SCIM New connection form links the connection to a SAML provider, so SAML sign-in through that provider uses the connection's attribute mapping. The link is set only when the connection is created.
- A content entry keeps the values of a field named `status`, `system`, `created_by` or `updated_by` on create and on every edit. Before, the form dropped them, and a required field with one of those names could not be saved.
- The Mention picker in content comments offers only accounts of the entry's tenant. Before, a super admin was offered every account on the instance, and picking one from another tenant refused the whole comment.
- A new audit retention policy starts with archival off, as the API stores a policy that does not mention it. Before, the same policy archived when made in the console and deleted outright when made through the API.
- A cost budget covers its last day in full. Before, a budget for a whole month ended a second before that month's cost line and never counted it.
- The tenant delete question says the stored files stay until the storage backend's own lifecycle rules remove them. Before, it said every file went with the tenant.
- An erasure that kept records under an address another account in the tenant also holds shows its own warning, which says the kept records cannot be told apart from that account's data. Before, it read as a failed part and offered a retry that erased nothing.
- The pending migration count in the header updates after a schema save, a delete or an apply, without a page load.
- The schema DDL preview lists each field rename the save runs first. Before, a preview whose only change was a rename said "No DDL changes".
- The schema builder's column headings line up with their columns, and the columns switch to their narrow layout by the width of the field list rather than the window.
- The schema import drawer shows each rename once, from the old name to the new.
- An import refused for its size names the 50 MB file limit the drawer states.
- The import wizard's drop zone names the accepted formats in a short line that stays inside its border.
- An import rollback of one entry is confirmed in the singular.
- The recommendations page says a reader joins a group the first time a request signed in as that reader asks for its group, and that each reader's group is picked at random.
- When the console cannot render an error page of its own, it serves a page in its own words that names the status and offers Try again and the dashboard. Before, the reader got the framework's bare 500 page.
- A saved setting, a saved AI price and a failed migration sync are announced to screen readers.
- Opening an entry that cannot be read no longer leaves an unhandled error on the server.
- Toasts, copy confirmations and saved outcomes are read out by the Orca screen reader in Chrome and Firefox. Before, they carried a status role, which Orca does not speak.
- A screen reader says why the flow editor refused a connection. Before, the reason only showed in a floating panel.
- A screen reader reads out the notices that a password reset link or an email sign-in link was sent, that the password changed, and that every row of an import dry run passes. Before, these stayed on screen without being announced.
- A tab strip placed low on a long page no longer scrolls the page down to it when it appears.
- The public search card on the Search page says what a picked content type exposes: a query matches every field of its published entries, and a snippet can quote any of them. Before, it said a result never carried the stored body.

## [0.22.0] - 2026-10-26

### Added

- Content history settings, under Settings, turn history on for every content type, some of them or none, and set how long versions and the activity log are kept. An entry whose type keeps no history says so where its versions would be listed. A content activity page lists who changed which entry, with the action, where the change came from, the fields it touched and the version it made, narrowed by type, action, source and dates, and a super admin reads every tenant's activity there. These need the engine release that serves them.

### Security

- The console image's runtime is now plain Alpine 3.24 with its packages upgraded, which brings zlib 1.3.2-r1 and the fix for CVE-2026-85091. The image is a single layer, so npm, npx, corepack and yarn are gone from its bytes as well as from the running container, and a scanner that reads each layer no longer reports their advisories. The entrypoint, command, user, port and health check are unchanged.
- The release workflow no longer grants every job a token for keyless signing, which nothing used.
- The console builds and runs on Node 26.12.1, the October 2026 Node.js security release, and its development tools moved past every advisory `pnpm audit` reported. The runtime image adds libatomic, which the Node 26 binary needs.

### Fixed

- Moving to another page no longer flashes the content area or the whole window white for a frame in the dark theme. The new page's content fades in on its own, without the browser's page snapshots, and the sidebar and the header hold still.
- Device sign-in: an account that lost its admin role after the approval page loaded sees that it cannot approve, instead of being asked to check a password that was right. A refused approval that carries no reason says the approval was refused.
- Folding or opening the schema list, the API reference side list or a flow editor panel from its own button keeps keyboard focus on the button that undoes it, so the next Tab no longer starts from the top of the page.
- Schema builder: a system field shows "required" only when it is, so the key of an optional relation no longer reads as required.
- API keys: the page reads the usage of every key it lists in one request instead of one request per key, so a page of 500 keys asks the engine 4 times instead of 503. This needs the usage plugin release that serves the combined read.
- GraphQL settings: the persisted query list pages through every query, 50 at a time, instead of showing the first 200 and saying the rest could not be reached.
- The pool health view gives up on an engine that does not answer within five seconds and says the engine is unreachable.

### Changed

- The console serves a readiness probe at `/readyz`, which answers 200 while the engine answers and 503 while it cannot be reached, with no session and no detail. The image's health check requests it, so a console that cannot reach its engine reads as unhealthy.

## [0.21.0] - 2026-10-20

### Added

- Moving to another page fades the page content while the sidebar and header stay in place, and pages outside the console frame, such as sign-in, fade whole. Changing only a filter or a page of results does not fade, reduced motion turns the fade off, and a browser without view transitions changes pages as before.
- Accounts a tenant's identity provider created carry a "Signs in through your identity provider" marker in the users list. The sign-in, password reset and email link pages take an optional organization, used when the address the console is reached on does not already name one, and a link that carries the organization fills the field in, where the reader can change or clear it. A new Sign-in settings page lets a tenant admin set how many days such an account may sign in without its provider, from 0 to 365, 30 by default. These need the engine release that serves them.

### Changed

- The theme toggle shows its name on hover as well as to a screen reader. The console runs ui-kit 0.40.0, and under reduced motion the kit's own rule ends the page fade instead of a second check in the console.
- The console's docs link and the README point at the documentation's new address, lyeve.com/docs. The old host redirects there.
- A release candidate image is published under its exact tag only, `X.Y.Z-rc.N`, and never as `latest` or the minor line.
- The release jobs that read secrets run in a release environment that admits only version tags. Pull requests no longer run the suite with the visual editors, which needs those secrets and failed on every pull request. The release runs it before it builds.
- The sidebar offers each role only the pages the engine lets it open. Editors, viewers and custom roles see the dashboard, the schema builder, flows, reviews and API access. An admin no longer sees gRPC, which only a super admin can open. An admin finds quotas and usage beside tenant costs, scoped to their own tenant.
- A page that cannot be read says why: the engine or its database did not answer, too many requests reached the engine, the role cannot open it, or the feature is not enabled. Each offers Try again where trying again can help.
- Every choice uses one kind of control: two to four short options are a segmented control, longer filters are chips that wrap, options that each need a sentence are radio buttons with a description, and long lists are searchable. Every delete confirmation names what it deletes. The AI provider kind and the data export format are radio buttons with a sentence for each, the export statuses are checkboxes that stay in sight, and the audit log action filter is searchable. The hints under the email transport and method and under a flow event trigger's kind belong to their control, so a screen reader reads them with it.
- Browser tab titles come from the page frame, and the sign-in frame and the copy controls come from ui-kit. A copy confirmation lasts 1.5 seconds, and the API key and backup codes say how to copy them by hand if copying fails. The page shown for a plugin that is not running has a tab title. Icon-only copy buttons on the API reference and in the schema editor show their tooltip again, and a new API key shows in full across lines instead of on one cut line.
- Under a finger, segmented controls and number steppers take a 44 pixel target, and the collapsed sidebar stacks a group's disclosure under its link, which also stops the rail scrolling sideways under a mouse. Both come with ui-kit 0.37.0. On a touch screen segmented controls, filter chips and page numbers each take a full-size target, and a phone's pager stays on one row, with ui-kit 0.38.2. On a phone, opening a schema folds the schema list to its header. The entry name, the Locales link, a tenant name, each profiler endpoint link and the API reference side list take a full touch target, and the API labs endpoint picker keeps the path readable. Tenant price cards stack until there is room for two, long telemetry metric names wrap, and route paths on the plugin page and the GraphQL endpoints stay on one line in a table that scrolls in its own box. The dashboard window segments, each How to enable it link on the plugins list, the Not enabled marker, the license page links, the quota warning switches and the API reference plugin fold also take a full touch target. The API labs endpoint picker keeps each row's Select button in view at the end of its box, so picking an endpoint on a narrow screen needs no sideways scroll with a finger or a mouse.
- The permission matrix draws each state with its own shape, so a grant, an inherited grant, a refusal and an exempt role read without color and keep their shape in high contrast mode.
- The plugin page colors HTTP methods the way the schema builder and the API reference do. An HTTP status takes one badge color on every page that shows one.
- The UI check refuses a style block in a component, a date or time written with no locale, and a native disclosure or dialog.
- A refusal at a license limit says what happened, then that a license allowing more lifts the limit, and only then that removing one also makes room. When the engine names a page where more can be bought, that link leads the notice, opens in a new tab and is named by what it opens, a plan or an add-on. The admin seat refusal on the users page and on a tenant's members, and the flow limit refusal, read this way.
- Two-factor: adding an authenticator app to an account that already holds a second factor asks for proof of one, a current code or a backup code, or beside a passkey the passkey itself on a click. Replacing an app that is set up asks for a current code from it or an unused backup code, and the page no longer says that starting setup replaces the app at once, because the new key replaces it only once a code from it verifies. A setup begun before the account held a factor is refused at its confirm step and sends the reader back to start again, and a refused code on an account with only a passkey no longer mentions an authenticator app. These need the engine release that requires the proof.
- A page reads the signed-in account once per request instead of running the console frame's whole load again on every move between pages. A visit to the jobs page asks the engine twice instead of seven times, tenants three times instead of eight and the permissions page five times instead of ten. The page shown after a form post still asks the engine again, so a session the post ended goes to sign-in.
- Tenants: the usage page says its API-call and bandwidth figures count only requests made with an API key, so requests from a signed-in session never appear in them.

### Fixed

- Choosing an option in an autocomplete field posts the option's value rather than the label shown in the field. A dismissed notification leaves from where it stood instead of jumping to the corner of the stack. Both come with ui-kit 0.35.2.
- The console names the person's browser to the engine on every call, so sign-in risk, trusted devices and the audit trail see the real browser instead of the console's server.
- Remembered devices show the browser when the engine sends one, instead of reading as unrecognized.
- API keys: the schema catalog switch says it lists only the content types the key may read, so a key with the switch and no content access sees an empty list.
- Reviews: a stage's escalation user, a review's assignees and the Assignments table name accounts by email, and entries by title, instead of raw ids. A caller who may not list the accounts keeps the typed fields. A definition whose stages could not be read says so instead of showing none.
- Releases: Include entry offers the most recently changed entries by title, grouped by collection and searchable, and its button says Include.
- Media: Build URL keeps the Width, Height and Quality fields, and a focal point click is measured against the image rather than its frame. Asking for a description with no AI provider enabled says so, and a spent AI budget and a license without AI each have their own sentence. After a delete, focus moves to the upload control.
- Schema: a previewed column drop is badged as Queued, with a note that it drops data and runs only when a super admin applies it from History. A failed canvas layout read no longer claims the license leaves the canvas out, and an editor is told the role cannot open it.
- Imports: the rejected share names the rows it was counted against. The file picker lists only extensions, which no longer spill past the box on a phone, and the chosen file's size uses the console's byte format.
- Media: a server failure during an upload no longer prints its error text on the page, and a refusal shows the engine's own reason only when the engine sent it. When the engine does not confirm an upload, the page names the file and asks the reader to check the library, instead of saying nothing was uploaded when earlier files of the same pick, or the file itself, may have been stored.
- Imports: a refusal shows the engine's own sentence only when the engine sent it, and the console's sentence otherwise. A start that a proxy failed, or whose answer never came back, says the import was not confirmed and asks the reader to check the entries before trying again, because the import may still be running and a retry would import the rows twice. A preview or a dry run still says nothing was imported.
- Schema: the copy button on each collection API route reads curl, because it copies a curl command, and a screen reader hears which route it copies.
- Search: the example request on the public search card is now the one its copy button copies, shown in the kit's copy field with the method in its label.
- Every page loaded Inter and JetBrains Mono from Google's font service, so each visit sent the reader's address and browser to Google. The fonts now ship inside the console's build and are served from its own origin, the security policy allows no font service, and the fonts' license ships beside the build.
- Recommendations: the intro says what a reader gets, and the feed preview posts the chosen reader's id and shows the generated feed.
- Synthetic monitoring: the New probe hint names the interval floor the plugin answers, and Run now fails when any region failed. Open alerts appear on the page. A probe edit keeps the regions, headers, payload and expected response set through the API, asks for a stored password or token again, and names the masked headers it drops.
- Query monitor: a slow query analysis reads the plugin's answer and says why no plan was read.
- Experiments: the detail page reads variants and metrics again instead of answering 500, the minimum sample size reads as a total across variants, and an emptied description clears on save.
- Usage: a quota request names its requester by email. An admin sees their own tenant's quota, pending requests and usage. Approving or denying a request no longer fails with invalid JSON, a stored byte limit survives a save, storage and bandwidth read in GiB, and the page says when more requests wait than it shows. The quota drawer sets Delete apart from Save.
- GraphQL: schema field names no longer break mid-word.
- Observability: from 768 up to 1280 pixels wide the goroutine engine stats sit two to a row in each card, and the connection pool stats sit four to a row instead of seven, so Leak threshold, Completed, Goroutines and the engine name no longer run past their boxes at 1024 pixels.
- Events: the replay page says a replay reaches every listener and that the field is a run name.
- Permissions: a schema rule reads as replacing the wildcard rule, as the engine applies it, and an empty rule that closes a schema to a role can be saved. A role ceiling refusal prints the numbers it carried.
- Message broker: with no broker set, the page says events are discarded instead of claiming delivery, and it reads the outbox.
- Analytics: the page says both APIs are counted, and each HTTP method bar states its share of all requests.
- SCIM: the pager counts connections, and the token note matches the 32-character minimum. The removal switch shows on and fixed, because the plugin acts on every removal, and its hint says Okta and Microsoft Entra mark a person inactive, which always disables the account. A connection stored with the switch off reads Deleted, and the count of connections by that switch is gone.
- Errors: the alert list reads the plugin's answer, so open alerts and their triage buttons appear. An alert whose code sits past the first page of the catalog is no longer labeled unclassified.
- Logs: a one-word search also finds a request or trace id, and the default level reads as the engine names it. An alert with no cooldown set shows none instead of 10m.
- OAuth: the providers table shows the API path where provider sign-in starts.
- Cache: the URL of the retired metrics route is gone. A tenant admin can flush their tenant's responses, and a tag flush stays with a super admin because it reaches every tenant. A super admin signed in to a tenant is told the flush clears only that tenant. The flush button, confirmation and toast say what the flush removes, a provider that cannot list its entries says so, and New rule waits at the rules ceiling.
- An outage of the engine's database no longer signs everyone out. Only a session the engine has ended sends a reader to sign in again, and a page that cannot be read during an outage says so and offers Try again. A missing admin seat, an address rule or a request limit each say what they are. A signed-in reader whose engine is away sees the outage page instead of the setup screen, and a form posted then keeps its edits. The device approval page reads a busy engine as busy.
- A second factor reads as an invalid code only when the engine refused the code. Setup says when the engine did not answer. An expired or spent challenge says the sign-in expired and returns to the first step. An account with no authenticator app is told to ask an administrator instead of signing in again in a loop, and a locked account leaves the code step. The two-factor settings say a passkey keeps two-factor on and offer to set up an app, and they say that starting setup replaces an app already set up.
- A list, dashboard or panel whose read failed no longer shows its first-run state, or zeros with a create button. It says the read failed. A detail page says Not found only for a record that is missing. A failed read inside a page, such as the security report, the permission rules, captures, cache providers, import templates, idempotency counters or a release's conflicts, says whether the role, the license or the engine stopped it. A flow whose versions could not be read says so, and Publish no longer turns primary as if the draft differed.
- Values the console could not read are no longer shown as real: the search ranking, cost prices, the two-factor status, and a table's row count in the schema confirmations. The license page no longer says the instance runs unlicensed when the license could not be read, and the PII page, the plugin status and the schema list count say a value is unknown. The AI retention card shows values only after the instance settings were read, and a failed provisioning read no longer says provisioning is not enabled. Realtime activity counters say they cover the whole instance, and the idle socket count is gone. A flow run whose values are withheld from the reader says so instead of showing null, and offers no copy of them. The connection pool card reads the health the engine sends.
- GDPR: an erasure that partly failed reads as incomplete, and one stopped by a legal hold names the holds and says how to release them.
- A form drawer shows its failure inside the drawer, and a page with several forms shows each failure only on the form that sent it. This holds on the users, API keys, storage, jobs, reviews, releases, search and webhook pages, and a refused media delete shows in that file's drawer.
- A new entry of a localized schema opens without the localization plugin, and its locale picker is labeled. The first save of a translation sends the source title when none was given, the panel says what an empty title saves, and fields left empty keep the source value. A locale past the free ceiling says how many are in use and how many the instance allows.
- Pages offer no control the reader's role or license cannot use. Webhook, retention, storage, SAML, SCIM and rate-limit writes are offered to super admins only, and unlicensed telemetry, captures, flow datasources and tenant rate limits are disabled with the reason. Without the paid email capability, New trigger and Edit are disabled with the reason. Incoming webhook create and edit, webhook replay, dismissal and retry, and paid quota fields are held with the reason once the license refuses them. The plugin Settings button and a migration apply are offered to super admins only, an editor or viewer who opens content is told the role cannot, and the sign-in page leaves out password reset and the email link when their plugin does not run.
- Retention enforcement reports the entries it deleted. A healthy storage provider passes its test. Email triggers show a license refusal and require an admin. The flow assistant shows its cost, and a busy export says to try again. Retention enforcement also reports a policy whose archive failed. A license key exchange failure says whether trying again can help, and a renewal that got no answer says to reload.
- Unsaved edits survive turning a members page, saving another part of the customization, restoring a prompt version, and refreshing the telemetry page.
- A save no longer resets what its form does not show. Captcha and storage keep the failure threshold and cost weight, search weights keep the boost rules, a rate limit rule clears its role and moves only to a named tenant, a cleared job payload is sent as an empty object, and a PII rule keeps a priority of 0. An Azure storage provider's form shows its endpoint, so a save keeps it. An analytics destination and a flow datasource say how a save replaces stored settings or secret headers.
- The flow editor's runs page turns without asking to discard the draft, and the live log tail stays open when the page refreshes. Renaming a flow to a taken slug or publishing a taken HTTP path marks the canvas and says which conflict it is, a node this instance does not enable is marked in a test run, and a refused datasource name shows at its field.
- Synthetic probes and flow variables page through every row, and the content list filters by status. Budgets past 100, retention policies and holds, the dead letter queue, incoming webhooks, an entry's revisions and the error code catalog are read past their first page. Any older revision opens by its number, a search shows the total that matched and pages by 200, and the accounts list and the token request log land on a page that holds rows. Residency, GraphQL persisted queries, synonyms, the webhook delivery history and the data export tiles say when they show only part.
- Webhooks: a test, a delivery retry, and a dead letter replay or dismiss show their result instead of stopping the page's updates, and the delivery history shows the webhook that was asked for. A rotated secret shows once in a copyable panel, a dead letter replay reports the status the receiver answered, and a permanent dead letter delete asks first by name.
- Tenants: editing a super admin's home membership keeps the super admin role, and a grant for an account the lookup did not find is refused. An emptied plan saves as free, the slug hint states the 63-character rule with a valid example, and a refused slug shows at its field. A tenant's page says when its accounts could not be read.
- Passwords: every form that sets one refuses a password over 72 bytes before sending it, so a reset link is not spent on it. The engine's minimum applies rather than a fixed 12 characters.
- SAML: clearing a provider's logout URL clears it, an edit that empties the entity ID or sign-on URL is refused, and a new provider shows its signing switches on as the plugin sets them.
- AI: a spent monthly budget no longer reads as a missing license, so the flow assistant keeps its prompt. A role refusal names the lowest role that may act, and a save the engine refuses whole names what it refused.
- Content: a value the schema refuses is marked at its field, and a many to many link that did not save is named instead of the save reading as a success.
- Request captures: a super admin's list says it covers every tenant and names each row's tenant. A capture from another tenant cannot join a replay set, and its checkbox says why.
- Audit log: an export sends the filter in force and states its ceiling, a reversed date range is swapped, a refused prune shows its reason, and the action filter offers every action in the window. Data export hints state the row ceiling.
- Residency: a region asked for closed is created and then closed, and the edit form says stored coordinates cannot be cleared.
- Headings step down one level at a time under the page title on every page, empty states included. Search boxes carry labels a screen reader announces, and the button that inserts a table name says that name. After a rule is removed, focus moves to the rules filter, and picking a schema on a narrow screen moves focus to the button that shows the list again. Schema statement SQL, the API reference try it block, the error page's detail and the JSON field preview use the kit's disclosure. A notice that states a standing fact, such as this browser being trusted or the config bundle holding secrets, stays in place.
- A session no longer ends when its access token expires, because the console renews it before expiry. A session the engine ended sends the reader to sign in with a way back to the page they were on, and after a form post that way back names the page alone. Renewals never count against an address's limit, so readers on a busy shared network stay signed in. Sign-out revokes the session's refresh token, and sign-in no longer fails with a server error behind a proxy that hides the browser's address.
- A console started without the internal engine address renews a session instead of hanging every page once the session is two minutes from expiry.
- Rate limits: the page stays up when two live counters differ only by tenant, and each live counter says which tenant it counts, or that it counts the whole instance or requests with no tenant.
- On a phone the GraphQL endpoint notes keep a readable width and the table scrolls in its box, and below 1280 pixels the GraphQL schema tables stack instead of sitting three across with a description column a few letters wide. A review stage stays on one line in the definitions table, and an AI price's update time stays on one line. On a phone the stage name in the New review definition form keeps a readable width beside its number and its placeholder shows whole, with the stage buttons on the line below.
- Under a finger the flow name, the only way to open a flow, takes a full touch target, as do the content sort headers and every switch in the SAML provider form, new or edited.
- Under a finger the hour and minute of a time picker, such as the one in the event replay form, each take a full-size target, and a tap anywhere in the picker lands on a field. This comes with ui-kit 0.38.3.
- Search: result snippets show their matches highlighted and the rest as plain text, instead of printing the highlight tags and escaped characters. Only the standard character names are decoded, so an unknown one stays as written.
- Tenants: where the license does not include creating tenants, the page says so and offers the link the engine names, instead of a card with no way forward. A create refused at the tenant ceiling reads as a limit reached and shows its link. A not-enabled card names its link by what it opens, a plan or an add-on.
- Flows: removing a datasource header no longer posts its secret under the header below it, and turning a header's Secret switch on or off keeps the value already typed. On an edit, the form says that turning Secret on for a header replaces the stored secrets, as typing one does.
- Flows: the link beside a refused datasource write is named by what it opens, a plan or an add-on, and a link outside the console opens in a new tab.
- Under a finger the release name, the experiment name and the media filename, each the only way to open its row, take a full touch target.
- SAML: under a finger the Metadata and Test sign-in links of a provider row each take a full touch target, and the two no longer overlap.
- Dashboard: when the page the tenant chose to lead the dashboard cannot be read, the dashboard says so where that page would be, with Try again where trying again can help, instead of leaving it out. Only an admin is told the page was not found, because the plugin answers the same for a page hidden from the reader's role.
- A license refusal in a drawer or on a page that has its own Create or Save no longer adds a second primary button. Its link stays first as a secondary button, and stays primary only where it is the one action left, as on the permissions page at the role ceiling.
- Tenants: when the instance does not serve tenant provisioning, the page says so instead of saying the license does not include creating tenants.
- Dashboard: when the tenant's own dashboard cannot be read, the standard one says it stands in for it, with Try again.
- Flows: when the flow editor could not read the datasources or variables, the node form's hint says the datasources could not be read, and the inspector says so with Try again, instead of saying none exist. When the read was refused or is not enabled, the inspector leaves that row out instead of saying none.
- Flows: a failed test run says the engine did not answer, or that the run failed, instead of printing a proxy's error page or the browser's own words.
- On a phone the navigation drawer closes once a link in it opens its page.
- Under a finger the actions of a new API key, the modalities of an AI provider, the upgrade links in the flow and datasource drawers, the links on a release, Open flows on the message broker page, Clear selection in the profiler, Forgot password and the privacy export's Download JSON each take a full touch target. A release's conflict rows are spaced so their Open the other release links no longer overlap.
- Flows, imports and media: when the engine refuses a test run, an import step or an upload because the session token lapsed, the console renews the session and sends the request again, so the draft, the chosen file and the mapping stay in place. A session that really ended says to sign in again from another tab and keeps the work on the page. An import request that never reached the engine says so in the console's words.
- The API reference and the API labs say a request did not reach the engine without printing the runtime's error, which could name an internal address.
- AI: a 503 page from a proxy in front of the engine reads as the engine not answering, never as a missing provider or as the assistant's own sentence. Only the plugin's own answer that no provider is enabled reads as a missing provider, so a database failure behind the engine, or a provider that did not list its models, says the page or action failed.
- Tenants: where creating is not served or not licensed and no tenant is listed, the page no longer speaks of tenants below or asks for a create it does not offer, and a refused provisioning read keeps the link it names.
- Content: Add to release no longer offers a release whose items could not be read, which may already hold the entry.
- Jobs: a link that names a job the page cannot open says the job was not found, or that it could not be read, with Try again.
- A link to where a feature is turned on is no longer named with the license page's own label when it opens another page.
- The notes under the telemetry header choice and a JSON field's edit choice are read with their control by a screen reader, and the setup page shows each restart command in a copy field.
- Under a finger, each option of an open select, multiple select or autocomplete list, each day of a date picker, each choice in a checkbox or radio group, the close button of a dialog and the clear button of an autocomplete take a full touch target, and the date picker fits a 320 pixel screen. Under the keyboard, number fields, multiple selects, file drops and the search box of an open list show the focus ring. The active tab's count and the sidebar badges read at 4.5:1 or better in both themes, the phone navigation drawer slides out as it slides in, and a dismissed banner fades away. These come with ui-kit 0.38.4.
- Under a finger, the remove cross on each chip of a multiple select and on a removable tag keeps its touch target off its neighbors, so a tap meant for the field or the next chip no longer removes a value. A multiple select is read in the order Tab reaches it, the field first, and a list or a date picker wider than the room it opens in shrinks to fit. These come with ui-kit 0.38.5.
- Localization: under a finger, the default locale's tag sits level with the removable tags beside it.
- The browser's toolbar color follows each switch of the theme control. It used to keep the color the page loaded with until the next load.
- Content: a list column that links to another entry shows the linked entry's title for an entry saved in the console, and for one the console took in from a row written through the API, instead of an empty cell.
- A screen reader names every row of a JSON field's key and value editor. Every row used to share one Key id and one Value id, so only the first row's fields had a name. This comes with ui-kit 0.39.0.
- A list or calendar opened in a dialog too short for it opens whole below its field, and the dialog grows or scrolls to show it. Under a finger, a tap just inside a number no longer steps it, the Show and Copy buttons beside a secret no longer overlap, and a multi-select's remove crosses stay inside the field. The show, hide and copy icons in password and copy fields are 14 pixels, matching their text, and the sidebar toggle is 20 pixels. These come with ui-kit 0.39.0.
- The sign-in and email link pages take a whole 16-character backup code as the second factor, where the field stopped at 10. Every field that takes a backup code keeps the full keyboard on a phone instead of a number pad, because a backup code holds letters.
- Device approval: every refusal of the approval's confirmation, such as for an account whose only second factor is a passkey, shows on the form in the engine's own words and leaves the request open. Only a refusal that named a password or a code did before, and any other read as a missing role to an admin who holds it.
- Password reset: when the engine's password policy refuses the new password, the form stays and shows the engine's sentence, and the link still works. The refusal used to read as a spent or expired link.
- Residency: when a new region could not be closed after it was created, the notice says the region still takes new tenants.

### Security

- The console image runs on Node 24.22 with OpenSSL 3.5.8, which carries the fix for CVE-2026-14456. Its runtime no longer carries npm, npx, corepack or yarn, which the server never runs and whose own dependencies brought one critical and ten high advisories into every scan of the image. A command that ran one of them inside the container, such as through `docker exec`, now fails with "not found".

### Upgrade notes

- This console needs lyeve-core 0.55.0 or later, so upgrade the engine first. Some of its pages call routes that earlier engines do not serve.
- Run one console replica, or give the proxy cookie affinity when you run several, because two requests that renew one session on different replicas at the same moment can end that session.

## [0.20.1] - 2026-10-10

### Fixed

- The setup page's step indicator marks the current step. Creating the first administrator showed Restart as current.
- Setup says which password rule the engine refused, such as "Password must be at least 12 characters.", instead of "Setup failed.". The setup placeholder and the users page hint say 12 characters, the engine's default.
- The entry list shows a linked entry by its title, such as an author's name, instead of the start of its id.

## [0.20.0] - 2026-10-10

### Changed

- Observability: the goroutine engine's tuning forms are disabled, with the
  reason, when the install's license does not include tuning. The readings
  stay available. A tuning change that the server refuses for the license is
  shown as a license refusal rather than a failure.

## [0.19.0] - 2026-10-07

### Added

- Settings > Email > Templates: list, create, edit, preview and delete the
  tenant's email templates. A new template starts blank or from a
  ready-made one. The page shows how many templates the instance holds
  against its limit, marks the templates a sign-in mail is sent from as
  required, offers no delete for them, and names the link variable their
  body has to keep. A preview renders the mail with sample values in a
  sandboxed frame.
- Alerts: shared alert channels (email, Slack, Discord, a signed webhook and
  PagerDuty) for failed jobs, error spikes, log volume rules and uptime
  probes. Error tracking gains resolve, ignore, reopen and assign, and log
  volume rules are saved one at a time.
- Observability: response cache rules and the cache providers left out,
  request capture rules and saved replay sets, and the analytics
  destinations page with its delivery queue.
- Rate limits: a tenant's own limit, address allow and deny lists, and the
  refusal history.
- Imports: workbooks with a sheet picker, saved mapping templates and the
  date, split and lookup transforms.
- Settings: a tenant's own captcha provider and keys, and a tenant's own
  metrics destination.
- Reviews: stage quorum, escalation and conditions, with the reviewers and
  approvals shown on each entry.
- Content: the revision window on an entry's history.
- Each page reads what the instance allows from the plugin and shows a
  refusal with the limit it reached.

- The schema builder asks the schema plugin whether this install draws the
  canvas and accepts a saved preset. Where it does not, the Canvas view
  shows where to enable it and the presets drawer offers the built-in
  presets without the save form.
- The canvas starts from the layout saved on the instance and saves it
  again after a drag, so every admin of the tenant opens the same diagram.
- The triggers page links to the templates page when the tenant has no
  active template.

## [0.18.2] - 2026-10-06

### Changed

- The license page with no license says that everything that needs none is running, and offers a key as optional: "Add a license key", with a hint that a key is only needed for what a license grants.

## [0.18.1] - 2026-10-06

### Changed

- Takes ui-kit 0.34.0, where every Select is the kit's listbox. The lint that required `mode="listbox"` on each one is retired, and a hand-written option list is refused instead.

## [0.18.0] - 2026-10-05

### Added

- The LyEve admin console: a SvelteKit 2 and Svelte 5 application that runs
  the engine from a browser. It keeps no data of its own and reaches the engine
  over its REST API from its own server.
- Content: a schema builder, content lists and an editor with rich text, a
  media library, search settings, imports with a dry run and rollback, and data
  exports with schedules.
- Automation: a flow editor with templates, runs and validation, jobs with
  their history, webhooks, and email triggers.
- Access: users and roles, API keys, admin tokens with named grants, expiry and
  rotation, device approval for a command line sign-in, GDPR requests, and a
  page per tenant for what it may use and who acts in it.
- Operations: a dashboard a tenant can compose, logs, analytics,
  observability, the audit log with its retention tab, and an API reference
  that sends a request to the listener that serves the path.
- A setup screen for an engine started in setup mode. It shows what the engine
  is missing, waits for the restart, and creates the first super admin with the
  setup token the engine requires.
- A page per plugin with its state, version and start time, the routes it
  serves and who may call each, and for a super admin the requests the
  profiler sampled through it.
- Plugin pages that follow the engine. The sidebar lists a plugin's pages only
  while the engine runs that plugin, read from `GET /api/admin/plugins/running`.
  A plugin page opened by its address while the plugin does not run says why in
  its place.
- Licensing support. The console runs against any engine build and shows what
  the engine reports:
  - `GET /api/admin/entitlements` carries `license_module`, which says whether
    the engine links one, beside the plan, its state and the enabled features.
  - `GET /api/admin/license` supplies the label, the expiry and the links the
    license module serves.
  - A feature the engine does not enable shows one neutral "not enabled on
    this instance" state, linked where the engine or the module points.
- An editor seam in `src/lib/canvas`. The official image adds visual flow and
  schema editors under a separate license. A build from source shows list
  editors: flows open in an outline of the trigger and nodes in run order with
  their settings and input sources, and the schema builder offers its list
  editor alone.
- Signed engine requests. With `ADMIN_CONSOLE_KEY` set to the engine's value,
  every engine call names the browser's address and is signed with that key, so
  the engine's login limiter and device risk count each user rather than this
  server.
- The users page explains a refusal to add another admin, with the count the
  engine reports. A tenant's membership grant explains the same refusal.
- One notice for a write the license refuses: the count against the ceiling
  for a capacity limit, the capability's name otherwise, and a link to the
  license page. Every number comes from the refusal.
- Content releases: create a release, add and remove entries, schedule it,
  publish it now or cancel it, with the conflicts that stop it listed against
  their entries. The entry editor adds an entry to an open release.
- Editorial comments on an entry: threads, replies, mentions, resolve and
  reopen.
- Audit log streaming to an HTTPS endpoint, Splunk or Datadog, with lag, the
  last error, a test delivery, and a generated signing secret shown once.
- Failure alerts on a scheduled job: email, Slack, Discord or an HTTPS
  webhook, after a threshold of failures in a row.
- A focal point on an image and a builder for a signed transform URL.
- A monthly request limit on an API key, and a quota editor for each tenant.
- The webhook drawer edits the payload template, the JSONPath and field
  filters and the retry policy, and an edit sends back the settings it does
  not show.
- Config sync, for a super admin: export this instance's content types,
  flows, permission rules, webhooks and portable settings as one bundle sealed
  with a passphrase, then compare, dry run and apply a bundle from another
  instance. The plan lists each section's creates, updates, deletes and
  unchanged items with the problems that stop it, and an apply that stops part
  way names the section and key and what was kept.
- Releases has a row in the sidebar under Delivery.
- The new key drawer chooses access by schema and action: every schema, or a
  table of schemas with read, create, update and delete on each. Every other
  route group the engine opens to keys folds out below with its routes, and
  one whose path names something can be held to named values, such as one
  flow endpoint. The list shows each key's scopes one resource a line.
- Hourly and daily request limits beside the monthly one, on the new key
  drawer and on the limits dialog of every key.
- On an install with several tenants, the new user form on Users asks which
  tenant the account belongs to and creates it there, because the engine
  refuses an account that names no tenant.

- A tab icon on Settings > Customization, beside the logo. It takes the same
  files and the same three ways in: an upload, a library file or an address.

### Fixed

- A response whose headers cannot be changed, such as one passed through
  from the engine or a redirect, takes the security headers without a 500.

- On an install with several tenants, the sign-in page opened on a
  tenant's domain carries that tenant's brand and sign-in providers. The
  console signs the host the browser opened into its engine requests.

- The sign-in, password reset and magic link pages carry the tenant's logo,
  name and accent, read from the engine's public brand route.
- Every tab title ends in the tenant's name once it has one, and the tab icon
  follows the tenant's.
