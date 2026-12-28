import { test } from 'node:test'
import assert from 'node:assert'
import EventEmitter from 'eventemitter3'
import stateRouterFactory from '../index.js'
import getTestState from './helpers/test-state-factory.js'
import mockRenderFn from './helpers/renderer-mock.js'

const urls = window => window.navigation.entries().map(entry => entry.url.split(`#`)[1])
const currentIndex = window => window.navigation.currentEntry.index

const waitForState = (stateRouter, stateName) => new Promise(resolve => {
	const onStateChangeEnd = state => {
		if (state.name === stateName) {
			stateRouter.removeListener(`stateChangeEnd`, onStateChangeEnd)
			resolve()
		}
	}
	stateRouter.on(`stateChangeEnd`, onStateChangeEnd)
})

const goAndWait = async(stateRouter, stateName, parameters) => {
	const arrived = waitForState(stateRouter, stateName)
	stateRouter.go(stateName, parameters)
	await arrived
}

const tick = () => new Promise(resolve => setTimeout(resolve, 10))

// History ends up as [ /a, /previous, /guarded ] with the user on /guarded
async function startOnGuardedState() {
	const testState = getTestState()
	const { stateRouter } = testState

	const guard = {
		allow: false,
		calls: [],
		prevented: [],
		stateChanges: [],
		// Called with the destination when canLeaveState returns false
		whenBlocked() {},
	}

	stateRouter.addState({ name: `a`, route: `/a`, template: {} })
	stateRouter.addState({ name: `previous`, route: `/previous`, template: {} })
	stateRouter.addState({ name: `destination`, route: `/destination`, template: {} })
	stateRouter.addState({ name: `parent`, route: `/parent`, template: {}, defaultChild: `child` })
	stateRouter.addState({ name: `parent.child`, route: `/child`, template: {} })
	stateRouter.addState({
		name: `guarded`,
		route: `/guarded`,
		template: {},
		canLeaveState(domApi, destination) {
			guard.calls.push(destination)
			if (!guard.allow) {
				guard.whenBlocked(destination)
			}
			return guard.allow
		},
	})

	stateRouter.on(`stateChangePrevented`, (...args) => {
		guard.prevented.push(args)
	})

	await goAndWait(stateRouter, `a`)
	await goAndWait(stateRouter, `previous`)
	await goAndWait(stateRouter, `guarded`)

	stateRouter.on(`stateChangeStart`, state => guard.stateChanges.push(`start ${ state.name }`))
	stateRouter.on(`stateChangeEnd`, state => guard.stateChanges.push(`end ${ state.name }`))

	return { ...testState, guard }
}

test(`a blocked go() does not change the history`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`destination`, { foo: `bar` })
	await tick()

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
	assert.strictEqual(currentIndex(window), 3)
	assert.strictEqual(stateRouter.getActiveState().name, `guarded`)
	assert.deepStrictEqual(guard.stateChanges, [], `no state change events fire for a blocked navigation`)

	assert.strictEqual(guard.calls.length, 1)
	assert.deepStrictEqual(Object.keys(guard.calls[0]), [ `name`, `parameters`, `navigationType`, `retry` ])
	assert.strictEqual(guard.calls[0].name, `destination`)
	assert.deepStrictEqual(guard.calls[0].parameters, { foo: `bar` })
	assert.strictEqual(guard.calls[0].navigationType, `push`)
	assert.strictEqual(typeof guard.calls[0].retry, `function`)

	assert.deepStrictEqual(guard.prevented, [
		[ { name: `guarded`, parameters: {} }, { name: `destination`, parameters: { foo: `bar` } } ],
	])
})

test(`a blocked go() with replace does not change the history`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`destination`, {}, { replace: true })
	await tick()

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
	assert.strictEqual(guard.calls[0].navigationType, `replace`)
})

for (const cancelable of [ true, false ]) {
	const description = cancelable ? `that the browser lets the page cancel` : `that the browser does not let the page cancel`

	test(`a blocked Back press ${ description } leaves the user on the same history entry`, async() => {
		const { stateRouter, window, guard } = await startOnGuardedState()

		await window.userTraversal(-1, { cancelable })

		assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
		assert.strictEqual(currentIndex(window), 3)
		assert.strictEqual(stateRouter.getActiveState().name, `guarded`)
		assert.deepStrictEqual(guard.stateChanges, [])
		assert.strictEqual(guard.calls.length, 1)
		assert.strictEqual(guard.calls[0].name, `previous`)
		assert.strictEqual(guard.calls[0].navigationType, `traverse`)
		assert.strictEqual(guard.prevented.length, 1)

		guard.allow = true
		const arrived = waitForState(stateRouter, `previous`)
		await window.userTraversal(-1, { cancelable })
		await arrived

		assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
		assert.strictEqual(currentIndex(window), 2, `the entry that the user was blocked from is still there`)
	})

	test(`a blocked Forward press ${ description } leaves the user on the same history entry`, async() => {
		const { stateRouter, window, guard } = await startOnGuardedState()

		guard.allow = true
		await goAndWait(stateRouter, `destination`)
		const arrived = waitForState(stateRouter, `guarded`)
		await window.userTraversal(-1)
		await arrived
		guard.allow = false
		guard.calls.length = 0
		guard.stateChanges.length = 0

		await window.userTraversal(1, { cancelable })

		assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded`, `/destination` ])
		assert.strictEqual(currentIndex(window), 3)
		assert.strictEqual(stateRouter.getActiveState().name, `guarded`)
		assert.deepStrictEqual(guard.stateChanges, [])
		assert.strictEqual(guard.calls.length, 1)
		assert.strictEqual(guard.calls[0].navigationType, `traverse`)
	})

	test(`retry() repeats a blocked Back press ${ description } as a traversal`, async() => {
		const { stateRouter, window, guard } = await startOnGuardedState()

		await window.userTraversal(-1, { cancelable })

		guard.allow = true
		const arrived = waitForState(stateRouter, `previous`)
		guard.calls[0].retry()
		await arrived

		assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
		assert.strictEqual(currentIndex(window), 2)
		assert.strictEqual(guard.calls.length, 2, `canLeaveState runs again for the retry`)
		assert.strictEqual(guard.calls[1].navigationType, `traverse`)
	})

	// A canLeaveState function that saves and then calls retry() can get there at either of these times
	const retryTimes = {
		'in a microtask': fn => queueMicrotask(fn),
		'in a new task': fn => setTimeout(fn),
	}

	for (const [ when, schedule ] of Object.entries(retryTimes)) {
		test(`retry() works ${ when } after a blocked Back press ${ description }`, async() => {
			const { stateRouter, window, guard } = await startOnGuardedState()

			guard.whenBlocked = destination => schedule(() => {
				guard.allow = true
				destination.retry()
			})

			await window.userTraversal(-1, { cancelable })
			await tick()

			assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
			assert.strictEqual(currentIndex(window), 2)
			assert.strictEqual(stateRouter.getActiveState().name, `previous`)
			assert.strictEqual(guard.calls.length, 2, `canLeaveState runs again for the retry`)
			assert.strictEqual(guard.calls[1].navigationType, `traverse`)
		})
	}
}

test(`retry() repeats a blocked go() as a push`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`destination`, { foo: `bar` })
	await tick()

	guard.allow = true
	const arrived = waitForState(stateRouter, `destination`)
	guard.calls[0].retry()
	await arrived

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded`, `/destination?foo=bar` ])
	assert.strictEqual(currentIndex(window), 4)
	assert.deepStrictEqual(stateRouter.getActiveState(), { name: `destination`, parameters: { foo: `bar` } })
})

test(`retry() repeats a blocked go() with replace as a replace`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`destination`, {}, { replace: true })
	await tick()

	guard.allow = true
	const arrived = waitForState(stateRouter, `destination`)
	guard.calls[0].retry()
	await arrived

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/destination` ])
})

test(`retry() does nothing while canLeaveState still returns false`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`destination`)
	await tick()
	guard.calls[0].retry()
	await tick()

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
	assert.strictEqual(guard.calls.length, 2)
	assert.strictEqual(guard.prevented.length, 2)
})

test(`a blocked navigation to a state with a default child does not change the history`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()

	stateRouter.go(`parent`)
	await tick()

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded` ])
	assert.strictEqual(guard.calls.length, 1)
	assert.strictEqual(guard.calls[0].name, `parent.child`)
	assert.deepStrictEqual(guard.calls[0].parameters, {})

	guard.allow = true
	const arrived = waitForState(stateRouter, `parent.child`)
	guard.calls[0].retry()
	await arrived

	assert.deepStrictEqual(urls(window), [ undefined, `/a`, `/previous`, `/guarded`, `/parent/child` ])
	assert.strictEqual(guard.calls.length, 2, `canLeaveState runs once for each attempt`)
})

test(`a state change waits for the URL to change`, async() => {
	const { stateRouter, window, guard } = await startOnGuardedState()
	guard.allow = true

	const urlsAtStateChangeStart = []
	stateRouter.on(`stateChangeStart`, () => urlsAtStateChangeStart.push(window.location.href.split(`#`)[1]))

	await goAndWait(stateRouter, `destination`)

	const arrived = waitForState(stateRouter, `guarded`)
	await window.userTraversal(-1)
	await arrived

	assert.deepStrictEqual(urlsAtStateChangeStart, [ `/destination`, `/guarded` ])
})

test(`a router that does not pass navigation details still gets the URL put back with a replace`, async() => {
	const routes = {}
	const navigations = []
	let currentPath = ``

	const router = new EventEmitter()
	const navigate = type => path => {
		navigations.push(`${ type } ${ path }`)
		currentPath = path
		routes[path]({})
	}
	router.add = (route, fn) => {
		routes[route] = fn
	}
	router.go = navigate(`go`)
	router.replace = navigate(`replace`)
	router.location = { get: () => currentPath }

	const stateRouter = stateRouterFactory(mockRenderFn, `body`, { router, throwOnError: false })

	let allow = false
	const destinations = []

	stateRouter.addState({ name: `destination`, route: `/destination`, template: {} })
	stateRouter.addState({
		name: `guarded`,
		route: `/guarded`,
		template: {},
		canLeaveState(domApi, destination) {
			destinations.push(destination)
			return allow
		},
	})

	await goAndWait(stateRouter, `guarded`)

	stateRouter.go(`destination`)
	await tick()

	assert.deepStrictEqual(navigations, [ `go /guarded`, `go /destination`, `replace /guarded` ])
	assert.strictEqual(stateRouter.getActiveState().name, `guarded`)
	assert.strictEqual(destinations[0].navigationType, undefined)

	allow = true
	const arrived = waitForState(stateRouter, `destination`)
	destinations[0].retry()
	await arrived

	assert.strictEqual(navigations.at(-1), `go /destination`)
})
