import pathToRegexp from 'path-to-regexp-with-reversible-keys'
import EventEmitter from 'eventemitter3'
import parseQuerystring from './parse-querystring.js'

const noop = () => {}

// The Navigation API's methods return promises that reject when a navigation is cancelled,
// which is something this router does on purpose
const ignoreRejections = ({ committed, finished }) => {
	committed.catch(noop)
	finished.catch(noop)
}

export default function NavigationRouter({ window: browserWindow = globalThis.window } = {}) {
	const navigation = browserWindow && browserWindow.navigation

	if (!navigation) {
		throw new Error(`abstract-state-router's default router needs the Navigation API (window.navigation), which this environment does not have. Pass in a different router to the "router" option.`)
	}

	const emitter = new EventEmitter()
	const routes = []

	let uncommittedNavigation = null
	// The history entry that this router is moving back to in order to undo a navigation
	let undoTraversalKey = null
	// Pending for as long as the browser is not done with a traversal, and so would drop one that retry() starts
	let pendingTraversalPromise = null

	function trackPendingTraversal(promise) {
		const thisPromise = Promise.all([ pendingTraversalPromise, promise.then(noop, noop) ])
		pendingTraversalPromise = thisPromise
		thisPromise.then(() => {
			if (pendingTraversalPromise === thisPromise) {
				pendingTraversalPromise = null
			}
		})
	}

	const get = () => pathFromUrl(browserWindow.location.href)

	function navigate(url, history) {
		if (new URL(url).href !== browserWindow.location.href) {
			ignoreRejections(navigation.navigate(url, { history }))
		}
	}

	const go = path => navigate(urlForPath(browserWindow.location.href, path), `push`)
	const replace = path => navigate(urlForPath(browserWindow.location.href, path), `replace`)

	function evaluatePath(pathWithQuerystring, urlIsCurrentCallback, navigationDetails) {
		const { path, querystringParameters } = parsePath(stripHashFragment(pathWithQuerystring))
		const matchingRoute = routes.find(route => route.regex.test(path))

		if (matchingRoute) {
			const regexResult = matchingRoute.regex.exec(path)
			const routeParameters = {}
			matchingRoute.regex.keys.forEach((key, index) => {
				routeParameters[key.name] = regexResult[index + 1]
			})

			matchingRoute.fn({ ...querystringParameters, ...routeParameters }, navigationDetails)
		} else {
			// A "not found" listener is likely to navigate somewhere else, and a navigation that starts
			// before this one commits would replace the wrong history entry
			urlIsCurrentCallback(() => emitter.emit(`not found`, path, querystringParameters))
		}
	}

	function onNavigate(event) {
		if (!event.hashChange) {
			return
		}

		// Chrome drops a traversal to the entry that this navigation is going to if it starts before this task is over.
		// A retry() gets called that early when a promise resolves right after the navigation is cancelled.
		trackPendingTraversal(new Promise(resolve => setTimeout(resolve)))

		const { navigationType } = event
		const destinationUrl = event.destination.url
		const destinationKey = event.destination.key

		if (navigationType === `traverse` && destinationKey === undoTraversalKey) {
			undoTraversalKey = null
			return
		}

		let resolveCommitted = noop
		const committed = new Promise(resolve => {
			resolveCommitted = resolve
		})

		const thisNavigation = {
			url: destinationUrl,
			originKey: navigation.currentEntry && navigation.currentEntry.key,
			cancelled: false,
			resolveCommitted,
		}
		uncommittedNavigation = thisNavigation

		let eventIsBeingDispatched = true

		const navigationDetails = {
			navigationType,
			committed,
			cancel() {
				if (!eventIsBeingDispatched || thisNavigation.cancelled) {
					return
				}

				thisNavigation.cancelled = true

				if (event.cancelable) {
					event.preventDefault()
				}
				// Otherwise the browser will commit this navigation no matter what,
				// and onCurrentEntryChange moves back to the entry that the user was on
			},
			retry() {
				if (pendingTraversalPromise) {
					pendingTraversalPromise.then(navigationDetails.retry)
					return
				}

				const entryStillExists = navigation.entries().some(entry => entry.key === destinationKey)

				if (navigationType === `traverse` && entryStillExists) {
					ignoreRejections(navigation.traverseTo(destinationKey))
				} else {
					navigate(destinationUrl, navigationType === `replace` ? `replace` : `push`)
				}
			},
		}

		try {
			evaluatePath(pathFromUrl(destinationUrl), fn => committed.then(fn), navigationDetails)
		} finally {
			eventIsBeingDispatched = false
		}
	}

	function onCurrentEntryChange() {
		const committedNavigation = uncommittedNavigation

		if (!committedNavigation || committedNavigation.url !== browserWindow.location.href) {
			return
		}

		uncommittedNavigation = null

		if (!committedNavigation.cancelled) {
			committedNavigation.resolveCommitted()
		} else if (committedNavigation.originKey) {
			// Browsers only refuse to cancel traversals, so there is always an entry to move back to
			const { originKey } = committedNavigation
			undoTraversalKey = originKey
			const traversal = navigation.traverseTo(originKey)
			ignoreRejections(traversal)
			// Until the user is back on that entry, a traversal to the entry that they are on now does nothing
			trackPendingTraversal(traversal.finished)
			traversal.committed.catch(() => {
				// The traversal never happened, so there is no navigate event to ignore
				if (undoTraversalKey === originKey) {
					undoTraversalKey = null
				}
			})
		}
	}

	function onNavigateError() {
		uncommittedNavigation = null
	}

	navigation.addEventListener(`navigate`, onNavigate)
	navigation.addEventListener(`currententrychange`, onCurrentEntryChange)
	navigation.addEventListener(`navigateerror`, onNavigateError)

	emitter.add = (routeString, routeFunction) => {
		if (typeof routeFunction !== `function`) {
			throw new Error(`The router add function must be passed a callback function`)
		}

		routes.push({
			regex: pathToRegexp(routeString),
			fn: routeFunction,
		})
	}

	emitter.stop = () => {
		navigation.removeEventListener(`navigate`, onNavigate)
		navigation.removeEventListener(`currententrychange`, onCurrentEntryChange)
		navigation.removeEventListener(`navigateerror`, onNavigateError)
	}

	emitter.evaluateCurrent = defaultPath => {
		const currentPath = pathFromUrl(browserWindow.location.href)
		const currentLocation = stripHashFragment(currentPath)
		const canUseCurrentLocation = currentLocation && (currentLocation !== `/` || defaultPath === `/`)

		if (canUseCurrentLocation) {
			evaluatePath(currentPath, fn => fn())
		} else {
			replace(defaultPath)
		}
	}

	emitter.go = go
	emitter.replace = replace
	emitter.location = { get, go, replace }

	return emitter
}

function pathFromUrl(url) {
	const hashIndex = url.indexOf(`#`)
	return hashIndex === -1 ? `` : url.slice(hashIndex + 1)
}

function urlForPath(currentUrl, path) {
	const hashIndex = currentUrl.indexOf(`#`)
	return `${ hashIndex === -1 ? currentUrl : currentUrl.slice(0, hashIndex) }#${ path }`
}

function stripHashFragment(path) {
	const hashIndex = path.indexOf(`#`)
	return hashIndex === -1 ? path : path.slice(0, hashIndex)
}

function decodeUri(string) {
	try {
		return decodeURI(string)
	} catch (err) {
		return string
	}
}

function parsePath(pathWithQuerystring) {
	const questionMarkIndex = pathWithQuerystring.indexOf(`?`)
	const hasQuerystring = questionMarkIndex !== -1

	return {
		path: decodeUri(hasQuerystring ? pathWithQuerystring.slice(0, questionMarkIndex) : pathWithQuerystring),
		querystringParameters: hasQuerystring ? parseQuerystring(pathWithQuerystring.slice(questionMarkIndex + 1)) : {},
	}
}
