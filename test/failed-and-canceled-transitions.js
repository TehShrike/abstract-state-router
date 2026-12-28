import { test } from 'node:test'
import assert from 'node:assert'
import getTestState from './helpers/test-state-factory.js'

function createDeferred() {
	let resolve
	let reject
	const promise = new Promise((res, rej) => {
		resolve = res
		reject = rej
	})
	return { promise, resolve, reject }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function startTest(t, states) {
	const { stateRouter } = getTestState(t)
	const errors = []
	const cancellations = []

	Object.entries(states).forEach(([ name, state ]) => {
		stateRouter.addState({ name, route: `/${ name }`, template: {}, ...state })
	})
	stateRouter.on(`stateChangeError`, err => errors.push(err.message))
	stateRouter.on(`stateChangeCancelled`, err => cancellations.push(err))

	const goAndWaitFor = (name, params, event = `stateChangeEnd`) => {
		if (typeof params === `string`) {
			event = params
			params = undefined
		}
		const done = new Promise(resolve => stateRouter.once(event, resolve))
		stateRouter.go(name, params)
		return done
	}

	return { stateRouter, errors, cancellations, goAndWaitFor }
}

test(`canLeaveState is called after a failed transition`, async t => {
	let canLeaveStateCalls = 0
	const { goAndWaitFor } = startTest(t, {
		guarded: {
			canLeaveState: () => {
				canLeaveStateCalls++
				return true
			},
		},
		broken: {
			resolve: () => Promise.reject(new Error(`broken resolve failed`)),
		},
		other: {},
	})

	await goAndWaitFor(`guarded`)
	await goAndWaitFor(`broken`, `stateChangeError`)
	await goAndWaitFor(`other`)

	assert.strictEqual(canLeaveStateCalls, 2)
})

test(`canLeaveState can still prevent leaving after a failed transition`, async t => {
	let allowLeave = true
	const { stateRouter, goAndWaitFor } = startTest(t, {
		guarded: {
			canLeaveState: () => allowLeave,
		},
		broken: {
			resolve: () => Promise.reject(new Error(`broken resolve failed`)),
		},
		other: {},
	})

	await goAndWaitFor(`guarded`)
	await goAndWaitFor(`broken`, `stateChangeError`)

	allowLeave = false
	await goAndWaitFor(`other`, `stateChangePrevented`)

	assert.strictEqual(stateRouter.getActiveState().name, `guarded`)
})

test(`makePath uses the active state after a failed transition`, async t => {
	const { stateRouter, goAndWaitFor } = startTest(t, {
		guarded: {
			querystringParameters: [ `foo` ],
		},
		broken: {
			querystringParameters: [ `foo` ],
			resolve: () => Promise.reject(new Error(`broken resolve failed`)),
		},
	})

	await goAndWaitFor(`guarded`, { foo: `bar` })
	await goAndWaitFor(`broken`, { foo: `baz` }, `stateChangeError`)

	assert.strictEqual(stateRouter.makePath(null), `#/guarded`)
	assert.strictEqual(stateRouter.makePath(null, {}, { inherit: true }), `#/guarded?foo=bar`)
})

test(`makePath(null) still throws if the first transition fails`, async t => {
	const { stateRouter, goAndWaitFor } = startTest(t, {
		broken: {
			resolve: () => Promise.reject(new Error(`broken resolve failed`)),
		},
	})

	await goAndWaitFor(`broken`, `stateChangeError`)

	assert.throws(() => stateRouter.makePath(null), /previous state/)
})

test(`a canceled transition that fails later does not emit stateChangeError`, async t => {
	const slowStarted = createDeferred()
	const slowResolve = createDeferred()

	const { stateRouter, errors, goAndWaitFor } = startTest(t, {
		start: {},
		slow: {
			resolve: () => {
				slowStarted.resolve()
				return slowResolve.promise
			},
		},
		fast: {},
	})

	await goAndWaitFor(`start`)
	stateRouter.go(`slow`)
	await slowStarted.promise
	await goAndWaitFor(`fast`)

	slowResolve.reject(new Error(`slow resolve failed`))
	await flush()

	assert.deepStrictEqual(errors, [])
	assert.strictEqual(stateRouter.getActiveState().name, `fast`)
})

test(`a canceled transition that redirects later does not move the user or emit another cancellation`, async t => {
	const slowStarted = createDeferred()
	const slowResolve = createDeferred()

	const { stateRouter, cancellations, goAndWaitFor } = startTest(t, {
		start: {},
		slow: {
			resolve: () => {
				slowStarted.resolve()
				return slowResolve.promise
			},
		},
		fast: {},
		elsewhere: {},
	})

	await goAndWaitFor(`start`)
	stateRouter.go(`slow`)
	await slowStarted.promise
	await goAndWaitFor(`fast`)

	slowResolve.reject({ redirectTo: { name: `elsewhere` } })
	await flush()

	assert.strictEqual(stateRouter.getActiveState().name, `fast`)
	assert.strictEqual(cancellations.length, 1)
})

test(`a navigation cancels the transition in progress after a canceled transition fails`, async t => {
	const failingStarted = createDeferred()
	const failingResolve = createDeferred()
	const secondStarted = createDeferred()
	const secondResolve = createDeferred()

	const { stateRouter, errors, goAndWaitFor } = startTest(t, {
		start: {},
		failing: {
			resolve: () => {
				failingStarted.resolve()
				return failingResolve.promise
			},
		},
		second: {
			resolve: () => {
				secondStarted.resolve()
				return secondResolve.promise
			},
		},
		third: {},
	})

	await goAndWaitFor(`start`)
	stateRouter.go(`failing`)
	await failingStarted.promise

	stateRouter.go(`second`)
	await secondStarted.promise

	failingResolve.reject(new Error(`failing resolve failed`))
	await flush()

	await goAndWaitFor(`third`)
	secondResolve.resolve()
	await flush()

	assert.deepStrictEqual(errors, [])
	assert.strictEqual(stateRouter.getActiveState().name, `third`)
})

test(`a navigation started before stateChangeError finishes emitting is not clobbered by it`, async t => {
	const brokenStarted = createDeferred()
	const brokenResolve = createDeferred()
	const secondStarted = createDeferred()
	const secondResolve = createDeferred()

	const { stateRouter, errors, goAndWaitFor } = startTest(t, {
		start: {},
		broken: {
			resolve: () => {
				brokenStarted.resolve()
				return brokenResolve.promise
			},
		},
		second: {
			resolve: () => {
				secondStarted.resolve()
				return secondResolve.promise
			},
		},
		third: {},
	})

	await goAndWaitFor(`start`)
	stateRouter.go(`broken`)
	await brokenStarted.promise

	// Reject broken and navigate after attemptStateChange's catch schedules handleError's nextTick,
	// but before that nextTick fires stateChangeError
	brokenResolve.reject(new Error(`broken resolve failed`))
	brokenResolve.promise
		.catch(() => {})
		.then(() => {})
		.then(() => {})
		.then(() => {
			assert.deepStrictEqual(errors, [], `stateChangeError has not fired yet`)
			stateRouter.go(`second`)
		})

	await secondStarted.promise
	await flush()

	await goAndWaitFor(`third`)
	secondResolve.resolve()
	await flush()

	assert.deepStrictEqual(errors, [ `broken resolve failed` ])
	assert.strictEqual(stateRouter.getActiveState().name, `third`)
})
