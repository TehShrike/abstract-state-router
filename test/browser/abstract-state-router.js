import { test, before, after } from 'node:test'
import assert from 'node:assert'
import startBrowser from './helpers/browser.js'

let browser = null
before(async() => {
	browser = await startBrowser()
})
after(() => browser.stop())

// Opens a page with a state router that uses its default router.
// The "guarded" state only lets the user leave when window.allowLeaving is true.
async function openPageWithStateRouter(options) {
	const testPage = await browser.openPage(options)

	await testPage.page.evaluate(() => {
		const { makeStateRouter, makeRenderer } = window.asrTest
		const stateRouter = makeStateRouter(makeRenderer, document.querySelector(`#root`))
		window.stateRouter = stateRouter
		window.events = []
		window.allowLeaving = false
		// Called with the destination when canLeaveState returns false
		window.whenBlocked = () => {}

		// Every state's route is its name
		const link = stateName => `<a id="link-to-${ stateName }" href="#/${ stateName }">${ stateName }</a>`

		stateRouter.addState({ name: `list`, route: `/list`, template: `<h1>list</h1>${ link(`guarded`) }` })
		stateRouter.addState({ name: `other`, route: `/other`, template: `<h1>other</h1>` })
		stateRouter.addState({ name: `parent`, route: `/parent`, defaultChild: `child`, template: `<h1>parent</h1><ui-view></ui-view>` })
		stateRouter.addState({ name: `parent.child`, route: `/child`, template: `<h2>child</h2>` })
		stateRouter.addState({
			name: `guarded`,
			route: `/guarded`,
			template: `<h1>guarded</h1>${ link(`other`) }${ link(`parent`) }`,
			canLeaveState(domApi, destination) {
				window.events.push(`canLeaveState ${ destination.name } ${ destination.navigationType }`)
				window.blockedDestination = destination
				if (!window.allowLeaving) {
					window.whenBlocked(destination)
				}
				return window.allowLeaving
			},
		})

		stateRouter.on(`stateChangeStart`, state => window.events.push(`stateChangeStart ${ state.name } at ${ window.location.hash }`))
		stateRouter.on(`stateChangeEnd`, state => window.events.push(`stateChangeEnd ${ state.name } at ${ window.location.hash }`))
		stateRouter.on(`stateChangePrevented`, (blockingState, destination) => {
			window.events.push(`stateChangePrevented ${ destination.name }`)
		})
	})

	const { page, settle } = testPage

	return {
		...testPage,
		start: async() => {
			await page.evaluate(() => window.stateRouter.evaluateCurrentRoute(`list`))
			await settle()
		},
		go: async(stateName, options) => {
			await page.evaluate(([ stateName, options ]) => window.stateRouter.go(stateName, {}, options), [ stateName, options ])
			await settle()
		},
		click: async selector => {
			await page.click(selector)
			await settle()
		},
		setAllowLeaving: allow => page.evaluate(allow => {
			window.allowLeaving = allow
		}, allow),
		retry: async() => {
			await page.evaluate(() => window.blockedDestination.retry())
			await settle()
		},
		// Returns the events since the last time this was called
		takeEvents: () => page.evaluate(() => window.events.splice(0)),
		heading: () => page.evaluate(() => document.querySelector(`h1`).textContent),
		activeStateName: () => page.evaluate(() => window.stateRouter.getActiveState().name),
		assertNoPageErrors: () => assert.deepStrictEqual(testPage.errors, []),
	}
}

// History ends up as [ '#/list', '#/other', '#/guarded' ] with the user on #/guarded
async function openPageOnGuardedState(options) {
	const testPage = await openPageWithStateRouter(options)
	await testPage.start()
	await testPage.go(`other`)
	await testPage.go(`guarded`)
	await testPage.takeEvents()
	return testPage
}

const onGuarded = { hashes: [ `#/list`, `#/other`, `#/guarded` ], index: 2 }

test(`evaluateCurrentRoute replaces an empty URL with the default state's route`, async() => {
	const { start, history, takeEvents, heading, assertNoPageErrors, close } = await openPageWithStateRouter()

	await start()

	assert.deepStrictEqual(await history(), { hashes: [ `#/list` ], index: 0 })
	assert.deepStrictEqual(await takeEvents(), [ `stateChangeStart list at #/list`, `stateChangeEnd list at #/list` ])
	assert.strictEqual(await heading(), `list`)
	assertNoPageErrors()
	await close()
})

test(`evaluateCurrentRoute goes to the state for the URL the page was opened with`, async() => {
	const { start, history, activeStateName, close } = await openPageWithStateRouter({ hash: `#/other` })

	await start()

	assert.deepStrictEqual(await history(), { hashes: [ `#/other` ], index: 0 })
	assert.strictEqual(await activeStateName(), `other`)
	await close()
})

test(`state changes happen after the URL changes`, async() => {
	const { start, click, pressBack, takeEvents, history, close } = await openPageWithStateRouter()

	await start()
	await takeEvents()
	await click(`#link-to-guarded`)
	await pressBack()

	assert.deepStrictEqual(await takeEvents(), [
		`stateChangeStart guarded at #/guarded`,
		`stateChangeEnd guarded at #/guarded`,
		`canLeaveState list traverse`,
		`stateChangePrevented list`,
	])
	assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/guarded` ], index: 1 })
	await close()
})

test(`a default child's route replaces the parent's route`, async() => {
	const { start, go, history, activeStateName, close } = await openPageWithStateRouter()

	await start()
	await go(`parent`)

	assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/parent/child` ], index: 1 })
	assert.strictEqual(await activeStateName(), `parent.child`)
	await close()
})

test(`a blocked link click does not change the history`, async() => {
	const { click, history, takeEvents, heading, activeStateName, assertNoPageErrors, close } = await openPageOnGuardedState()

	await click(`#link-to-other`)

	assert.deepStrictEqual(await history(), onGuarded)
	assert.deepStrictEqual(await takeEvents(), [ `canLeaveState other push`, `stateChangePrevented other` ])
	assert.strictEqual(await heading(), `guarded`)
	assert.strictEqual(await activeStateName(), `guarded`)
	assertNoPageErrors()
	await close()
})

test(`a blocked go() does not change the history, with or without replace`, async() => {
	const { go, history, takeEvents, close } = await openPageOnGuardedState()

	await go(`list`)
	await go(`list`, { replace: true })

	assert.deepStrictEqual(await history(), onGuarded)
	assert.deepStrictEqual(await takeEvents(), [
		`canLeaveState list push`,
		`stateChangePrevented list`,
		`canLeaveState list replace`,
		`stateChangePrevented list`,
	])
	await close()
})

test(`a blocked link click to a state with a default child does not change the history`, async() => {
	const { click, retry, setAllowLeaving, history, takeEvents, close } = await openPageOnGuardedState()

	await click(`#link-to-parent`)

	assert.deepStrictEqual(await history(), onGuarded)
	assert.deepStrictEqual(await takeEvents(), [ `canLeaveState parent.child push`, `stateChangePrevented parent.child` ])

	await setAllowLeaving(true)
	await retry()

	assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/other`, `#/guarded`, `#/parent/child` ], index: 3 })
	assert.deepStrictEqual(await takeEvents(), [
		`canLeaveState parent.child push`,
		`stateChangeStart parent.child at #/parent/child`,
		`stateChangeEnd parent.child at #/parent/child`,
	])
	await close()
})

// In an iframe the browser does not let the page cancel traversals, so the router has to undo them afterwards
for (const inFrame of [ false, true ]) {
	const where = inFrame ? `in an iframe, where traversals can not be cancelled` : `in a top-level page`

	test(`a blocked Back press keeps every history entry ${ where }`, async() => {
		const testPage = await openPageOnGuardedState({ inFrame })
		const { pressBack, setAllowLeaving, history, takeEvents, heading, activeStateName, assertNoPageErrors, close } = testPage

		await pressBack()

		assert.deepStrictEqual(await history(), onGuarded)
		assert.deepStrictEqual(await takeEvents(), [ `canLeaveState other traverse`, `stateChangePrevented other` ])
		assert.strictEqual(await heading(), `guarded`)

		// The second Back press used to skip the entry that the first one was blocked from
		await setAllowLeaving(true)
		await pressBack()

		assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/other`, `#/guarded` ], index: 1 })
		assert.strictEqual(await activeStateName(), `other`)
		assert.strictEqual(await heading(), `other`)
		assertNoPageErrors()
		await close()
	})

	test(`a blocked Forward press keeps every history entry ${ where }`, async() => {
		const testPage = await openPageOnGuardedState({ inFrame })
		const { go, pressBack, pressForward, setAllowLeaving, history, takeEvents, activeStateName, assertNoPageErrors, close } = testPage
		const onGuardedWithForwardEntry = { hashes: [ `#/list`, `#/other`, `#/guarded`, `#/list` ], index: 2 }

		await setAllowLeaving(true)
		await go(`list`)
		await pressBack()
		await setAllowLeaving(false)
		await takeEvents()

		await pressForward()

		assert.deepStrictEqual(await history(), onGuardedWithForwardEntry)
		assert.deepStrictEqual(await takeEvents(), [ `canLeaveState list traverse`, `stateChangePrevented list` ])
		assert.strictEqual(await activeStateName(), `guarded`)
		assertNoPageErrors()
		await close()
	})

	test(`retry() continues a blocked Back press as a Back press ${ where }`, async() => {
		const testPage = await openPageOnGuardedState({ inFrame })
		const { pressBack, retry, setAllowLeaving, history, takeEvents, heading, assertNoPageErrors, close } = testPage

		await pressBack()
		await setAllowLeaving(true)
		await retry()

		assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/other`, `#/guarded` ], index: 1 })
		assert.deepStrictEqual(await takeEvents(), [
			`canLeaveState other traverse`,
			`stateChangePrevented other`,
			`canLeaveState other traverse`,
			`stateChangeStart other at #/other`,
			`stateChangeEnd other at #/other`,
		])
		assert.strictEqual(await heading(), `other`)
		assertNoPageErrors()
		await close()
	})

	// When the save that canLeaveState waits for takes no time, retry() is called while the browser
	// is still busy with the Back press that was blocked
	for (const when of [ `as soon as a promise resolves`, `in a new task` ]) {
		test(`retry() ${ when } continues a blocked Back press ${ where }`, async() => {
			const testPage = await openPageOnGuardedState({ inFrame })
			const { page, pressBack, history, takeEvents, heading, assertNoPageErrors, close } = testPage

			await page.evaluate(when => {
				const schedule = {
					'as soon as a promise resolves': fn => Promise.resolve().then(fn),
					'in a new task': fn => setTimeout(fn, 0),
				}[when]

				window.whenBlocked = destination => schedule(() => {
					window.allowLeaving = true
					destination.retry()
				})
			}, when)

			await pressBack()

			assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/other`, `#/guarded` ], index: 1 })
			assert.deepStrictEqual(await takeEvents(), [
				`canLeaveState other traverse`,
				`stateChangePrevented other`,
				`canLeaveState other traverse`,
				`stateChangeStart other at #/other`,
				`stateChangeEnd other at #/other`,
			])
			assert.strictEqual(await heading(), `other`)
			assertNoPageErrors()
			await close()
		})
	}
}

test(`retry() continues a blocked link click as a new history entry`, async() => {
	const { click, retry, setAllowLeaving, history, heading, close } = await openPageOnGuardedState()

	await click(`#link-to-other`)
	await setAllowLeaving(true)
	await retry()

	assert.deepStrictEqual(await history(), { hashes: [ `#/list`, `#/other`, `#/guarded`, `#/other` ], index: 3 })
	assert.strictEqual(await heading(), `other`)
	await close()
})
