**[Changelog](./changelog.md) • [Join the chat on Discord](https://discord.gg/G8FrErC) • [API documentation](#api)**

# Brief explanation

abstract-state-router lets you build single-page webapps using nested routes/states.  Your code doesn't reference routes directly, like `/app/users/josh`, but by name and properties, like `app.user` + `{ name: 'josh' }`.

Nested routes were a novelty when abstract-state-router released in 2014!  If you're interested in the motivation, check out [Why Your Webapp Needs a State-Based Router](https://joshduff.com/2015-06-why-you-need-a-state-router.html).

abstract-state-router has another huge advantage: you can use it with any templating/component library you like, and transition your app from one component library to another gradually when the day comes.

# Project status

This project is stable and has been used in production for years.

The last major version bump was in April of 2025 when the project was finally converted from CommonJS to ES Modules and support for callbacks was dropped (nearly 10 years after Promises were added to the language spec).

abstract-state-router is extensible without much work, so very few feature additions have been necessary.

# Current renderer implementations

- [RactiveJS](https://github.com/TehShrike/ractive-state-router)
- [Riot](https://github.com/TehShrike/riot-state-renderer)
- [virtual-dom](https://github.com/ArtskydJ/virtualdom-state-renderer)
- [Knockout](https://github.com/crissdev/knockout-state-renderer)
- [Svelte](https://github.com/TehShrike/svelte-state-renderer)

If you want to use the state router with any other templating/dom manipulation library, [read these docs](https://github.com/TehShrike/abstract-state-router/blob/master/renderer.md)!  It's not too bad to get started.

# Install

```sh
npm i abstract-state-router
```

Your CommonJS-supporting bundler should be able to `import make_state_router from 'abstract-state-router'` without issue.

# API

- [Instantiate](#instantiate)
	- [`options`](#options)
- [`addState`](#staterouteraddstatename-route-defaultchild-data-template-resolve-activate-querystringparameters-defaultparameters-canleavestate)
	- [`resolve`](#resolvedata-parameters)
	- [`activate`](#activatecontext)
	- [Examples](#addstate-examples)
- [`go`](#stateroutergostatename-stateparameters-options)
- [`evaluateCurrentRoute`](#staterouterevaluatecurrentroutefallbackstatename-fallbackstateparameters)
- [`stateIsActive`](#staterouterstateisactivestatename-stateparameters)
- [`makePath`](#stateroutermakepathstatename-stateparameters-options)
- [`getActiveState`](#stateroutergetactivestate)
- [Events](#events)
	- [State change](#state-change)
	- [DOM API interactions](#dom-api-interactions)

## Instantiate

```js
import createStateRouter from 'abstract-state-router'

const stateRouter = createStateRouter(makeRenderer, rootElement, options)
```

The `makeRenderer` should be a function that returns an object with these properties: render, destroy, and getChildElement.  Documentation is [here](https://github.com/TehShrike/abstract-state-router/blob/master/renderer.md) - see [test/support/renderer-mock.js](https://github.com/TehShrike/abstract-state-router/blob/master/test/helpers/renderer-mock.js) for an example implementation.

The `rootElement` is the element where the first-generation states will be created.

### options

Possible properties of the `options` object are:

- `pathPrefix` defaults to `'#'`.  If you're using HTML5 routing/pushState, you'll most likely want to set this to an empty string.
- `router` defaults to a hash router built on the browser's [Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation_API), which is in Chrome 102+, Safari 26.2+, and Firefox 147+.  To support older browsers, or to use pushState, install [hash-brown-router@3.x](https://github.com/TehShrike/hash-brown-router/) and pass in an instance of it.  See [Using a different router](#using-a-different-router).
- `throwOnError` defaults to true, because you get way better stack traces in Chrome when you throw than if you `console.log(err)` or emit `'error'` events.  The unit tests disable this.

## stateRouter.addState({name, route, defaultChild, data, template, resolve, activate, querystringParameters, defaultParameters, canLeaveState})

The addState function takes a single object of options. All of them are optional, unless stated otherwise.

`name` is parsed in the same way as ui-router's [dot notation](https://github.com/angular-ui/ui-router/wiki/Nested-States-%26-Nested-Views#dot-notation), so 'contacts.list' is a child state of 'contacts'. **Required.**

`route` is an express-style url string that is parsed with a fork of [path-to-regexp](https://github.com/pillarjs/path-to-regexp).  If the state is a child state, this route string will be concatenated to the route string of its parent (e.g. if 'contacts' state has route ':user/contacts' and 'contacts.list' has a route of '/list', you could visit the child state by browsing to '/tehshrike/contacts/list').

`defaultChild` is a string (or a function that returns a string) of the default child's name.  Use the short name (`list`), not the fully qualified name with all its parents (`contacts.list`).

If the viewer navigates to a state that has a default child, the router will redirect to the default child. (For example, if 'list' is the default child of 'contacts', `state.go('contacts')` will actually be equivalent to `state.go('contacts.list')`. Likewise, browsing to '/tehshrike/contacts' would take the viewer to '/tehshrike/contacts/list'.)

`data` is an object that can hold whatever you want - it will be passed in to the resolve and activate functions.

`template` is a template string/object/whatever to be interpreted by the render function. **Required.**

`resolve` is a function called when the selected state begins to be transitioned to, allowing you to accomplish the same objective as you would with ui-router's [resolve](https://github.com/angular-ui/ui-router/wiki#resolve).

`activate` is a function called when the state is made active - the equivalent of the AngularJS controller to the ui-router.

`querystringParameters` is an array of query string parameters that will be watched by this state.

`defaultParameters` is an object whose properties should correspond to parameters defined in the `querystringParameters` option or the route parameters.  Whatever values you supply here will be used as the defaults in case the url does not contain any value for that parameter. If you pass a function for a default parameter, the return of that function will be used as the default value.

`canLeaveState` is an optional function that takes two arguments: the state's domApi, and an object that describes the navigation that the user is attempting.  It returns a boolean.  If `canLeaveState` returns `false`, navigation from the current state will be prevented. If the function returns `true` the state change will continue.

### canLeaveState(domApi, destination)

When navigation is prevented, the URL and the browser history stay as they were.

The second argument has these properties:

- `name` and `parameters` of the state that the user is attempting to navigate to
- `navigationType` is `'push'` for a navigation that adds a history entry (a link click, or `go()`), `'replace'` for one that replaces the current entry, and `'traverse'` for one that moves through the history (the Back and Forward buttons).  It is `undefined` if you [use a router](#using-a-different-router) that does not report it.
- `retry()` attempts the navigation again in the same way that the user made it, so a blocked Back press is retried as a Back press.  `canLeaveState` is called again, so make sure it will return `true` this time.

```js
canLeaveState(domApi, destination) {
	if (domApi.hasUnsavedChanges()) {
		domApi.save().then(() => destination.retry())
		return false
	}
	return true
}
```

### resolve(data, parameters)

`data` is the data object you passed to the addState call.  `parameters` is an object containing the parameters that were parsed out of the route and the query string.

#### Returning values

Your `resolve` function must return a promise. Properties on the resolved object will be set as attributes on the state's component.

```js
async function resolve(data, parameters) {
	const [ user, invoice ] = await Promise.all([
		fetchUser(parameters.userId),
		fetchInvoice(parameters.invoiceId),
	])

	return {
		user,
		invoice,
	}
}
```

#### Errors/redirecting

If you return a rejected promise the state change will be cancelled and the previous state will remain active.

If you return a rejected promise with an object containing a `redirectTo` property with `name` and `params` values, the state router will begin transitioning to that state instead.  The current destination will never become active, and will not show up in the browser history:

```js
async function resolve(data, parameters) {
	throw {
		redirectTo: {
			name: 'otherCoolState',
			params: {
				extraCool: true
			}
		}
	}
}
```

### activate(context)

The activate function is called when the state becomes active.  It is passed an event emitter named `context` with four properties:

- `domApi`: the DOM API returned by the renderer
- `data`: the data object given to the addState call
- `parameters`: the route/querystring parameters
- `content`: the object returned by the resolve function

The `context` object is also an event emitter that emits a `'destroy'` event when the state is being transitioned away from.  You should listen to this event to clean up any workers that may be ongoing.

### addState examples

```js
stateRouter.addState({
	name: 'app',
	data: {},
	route: '/app',
	template: '',
	defaultChild: 'tab1',
	async resolve(data, parameters) {
		return isLoggedIn()
	},
	activate(context) {
		// Normally, you would set data in your favorite view library
		var isLoggedIn = context.content
		var ele = document.getElementById('status')
		ele.innerText = isLoggedIn ? 'Logged In!' : 'Logged Out!'
	}
})

stateRouter.addState({
	name: 'app.tab1',
	data: {},
	route: '/tab_1',
	template: '',
	async resolve(data, parameters) {
		return getTab1Data()
	},
	activate(context) {
		document.getElementById('tab').innerText = context.content

		var intervalId = setInterval(function() {
			document.getElementById('tab').innerText = 'MORE CONTENT!'
		}, 1000)

		context.on('destroy', function() {
			clearInterval(intervalId)
		})
	}
})

stateRouter.addState({
	name: 'app.tab2',
	data: {},
	route: '/tab_2',
	template: '',
	async resolve(data, parameters) {
		return getTab2Data()
	},
	activate(context) {
		document.getElementById('tab').innerText = context.content
	}
})
```

## stateRouter.go(stateName, [stateParameters, [options]])

Browses to the given state, with the current parameters.  Changes the url to match.

The options object currently supports two options:
- `replace` - if it is truthy, the current state is replaced in the url history.
- `inherit` - if true, querystring parameters are inherited from the current state.  Defaults to false.

If a state change is triggered during a state transition, and the DOM hasn't been manipulated yet, then the current state change is discarded, and the new one replaces it. Otherwise, it is queued and applied once the current state change is done.

If `stateName` is `null`, the current state is used as the destination.

```js
stateRouter.go('app')
// This actually redirects to app.tab1, because the app state has the default child: 'tab1'
```

## stateRouter.evaluateCurrentRoute(fallbackStateName, [fallbackStateParameters])

You'll want to call this once you've added all your initial states.  It causes the current path to be evaluated, and will activate the current state.  If no route is set, abstract-state-router will change the url to to the fallback state.

```js
stateRouter.evaluateCurrentRoute('app.home')
```

## stateRouter.stateIsActive([stateName, [stateParameters]])

Returns true if `stateName` is the current active state, or an ancestor of the current active state...

...And all of the properties of `stateParameters` match the current state parameter values.

You can pass in `null` as the state name to see if the current state is active with a given set of parameters.

```js
// Current state name: app.tab1
// Current parameters: { fancy: 'yes', thing: 'hello' }
stateRouter.stateIsActive('app.tab1', { fancy: 'yes' }) // => true
stateRouter.stateIsActive('app.tab1', { fancy: 'no' }) // => false
stateRouter.stateIsActive('app') // => true
stateRouter.stateIsActive(null, { fancy: 'yes' }) // => true
```

## stateRouter.makePath(stateName, [stateParameters, [options]])

Returns a path to the state, starting with an [optional](#options) octothorpe `#`, suitable for inserting straight into the `href` attribute of a link.

The `options` object supports one property: `inherit` - if true, querystring parameters are inherited from the current state.  Defaults to false.

If `stateName` is `null`, the current state is used.

```js
stateRouter.makePath('app.tab2', { pants: 'no' })
```

## stateRouter.getActiveState()

Returns the last completely loaded state

```js
// Current state name: app.tab1
// Current state params: pants: 'no'
stateRouter.getActiveState() // => { name: 'app.tab1', parameters: { pants: 'no' }}
```

## Events

These are all emitted on the state router object.

### State change

- `stateChangeAttempt(functionThatBeginsTheStateChange)` - used by the state transition manager, probably not useful to anyone else at the moment
- `stateChangeStart(state, parameters, states)` - emitted after the state name and parameters have been validated
- `stateChangeCancelled(err)` - emitted if a redirect is issued in a resolve function
- `stateChangeEnd(state, parameters, states)` - after all activate functions are called
- `stateChangePrevented(oldState: { name, parameters }, attemptedNavigationState: { name, parameters })`
- `stateChangeError(err)` - emitted if an error occurs while trying to navigate to a new state - including if you try to navigate to a state that doesn't exist
- `stateError(err)` - emitted if an error occurs in an activation function, or somewhere else that doesn't directly interfere with changing states. Should probably be combined with `stateChangeError` at some point since they're not that different?
- `routeNotFound(route, parameters)` - emitted if the user or some errant code changes the location hash to a route that does not have any states associated with it.  If you have a generic "not found" page you want to redirect people to, you can do so like this:

```js
stateRouter.on('routeNotFound', function(route, parameters) {
	stateRouter.go('not-found', {
		route: route,
		parameters: parameters
	})
})
```

### DOM API interactions

- `beforeCreateState({state, content, parameters})`
- `afterCreateState({state, domApi, content, parameters})`
- `beforeDestroyState({state, domApi})`
- `afterDestroyState({state})`

# Testing/development

To run the unit tests:

- clone this repository
- run `npm install`
- run `npm test`

The default router and the browser history behavior are tested in Chromium with [Playwright](https://playwright.dev/).  These tests are not part of `npm test`, they only need to run when `lib/navigation-router.js` or the `canLeaveState` handling changes.

- run `npx playwright install chromium` once
- run `npm run test:browser`

# State change flow

- emit stateChangeStart
- call all resolve functions
- resolve functions return
- **NO LONGER AT PREVIOUS STATE**
- destroy the contexts of all "destroy" states
- destroy appropriate dom elements
- call render functions for "create"ed states
- call all activate functions
- emit stateChangeEnd

# Every state change does this to states

- destroy: states that are no longer active at all.  The contexts are destroyed, and the DOM elements are destroyed.
- create: states that weren't active at all before.  The DOM elements are rendered, and resolve/activate are called.

# Using a different browser router

Now that the [Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation_API) has landed, this API could theoretically be deprecated in the future and replaced by an option to enable hash-based routing or full route ownership.

The `router` option takes any object with this API:

- `add(route, callback)` - `callback(parameters, [navigation])` is called when the user navigates to a path that matches the express-style `route` string
- `go(path)` and `replace(path)` - navigate to a path, adding a history entry or replacing the current one
- `evaluateCurrent(defaultPath)` - call the callback of the route that matches the current path, or navigate to `defaultPath` if there is no current path
- `location.get()` - returns the current path
- `on('not found', (path, querystringParameters) => {})` - emitted when no route matches

The second argument to the route callback is optional.  A router that passes it calls the route callback *before* the URL changes, with an object that has these properties:

- `navigationType`: `'push'`, `'replace'`, or `'traverse'`
- `committed`: a promise that resolves once the URL has changed.  It never resolves if the navigation is cancelled.
- `cancel()`: stops the navigation, leaving the URL and the history as they were.  Must be called before the route callback returns.
- `retry()`: makes the same navigation again

When a router does not pass that object, the abstract-state-router has no way to stop a navigation that `canLeaveState` blocks, so it puts the old URL back with `replace`.  This overwrites a history entry.  [hash-brown-router](https://github.com/TehShrike/hash-brown-router/) works this way.

# HTML5/pushState routing

The old way to get full route ownership.  To use it, pass in an options object with a `router` [hash-brown-router](https://github.com/TehShrike/hash-brown-router/) constructed with a [sausage-router](https://github.com/TehShrike/sausage-router), and then set the `pathPrefix` option to an empty string.

```js
import makeStateRouter from 'abstract-state-router'
import sausage from 'sausage-router'
import makeRouter from 'hash-brown-router'

const stateRouter = makeStateRouter(makeRenderer, rootElement, {
	pathPrefix: '',
	router: makeRouter(sausage())
})
```

However to use it in the real world, there are two things you probably want to do:

## Intercept link clicks

To get all the benefits of navigating around nested states, you'll need to intercept every click on a link and block the link navigation, calling `go(path)` on the sausage-router instead.

You would need to add these click handlers whenever a state change happened.

## Server-side rendering

You would also need to be able to render the correct HTML on the server-side.

For this to even be possible, your chosen rendering library needs to be able to work on the server-side to generate static HTML.  I know at least Ractive.js and Riot support this.

The abstract-state-router would need to be changed to supply the list of nested DOM API objects for your chosen renderer.

Then to generate the static HTML for the current route, you would create an abstract-state-router, tell it to navigate to that route, collect all the nested DOM API objects, render them as HTML strings, embedding the children inside of the parents.

You would probably also want to send the client the data that was returned by the `resolve` functions, so that when the JavaScript app code started running the abstract-state-router on the client-side, it wouldn't hit the server to fetch all the data that had already been fetched on the server to generate the original HTML.

## Who's adding this?

Track development progress in [#48](https://github.com/TehShrike/abstract-state-router/issues/48).

It could be added by  me, but probably not in the near future, since I will mostly be using this for form-heavy business apps where generating static HTML isn't any benefit.

If I use the abstract-state-router on an app where I want to support clients without JS, then I'll start working through those tasks in the issue above.

If anyone else has need of this functionality and wants to get keep making progress on it, I'd be happy to help.  Stop by the [chat room](https://discord.gg/G8FrErC) to ask any questions.

# License

[WTFPL](http://wtfpl2.com)
