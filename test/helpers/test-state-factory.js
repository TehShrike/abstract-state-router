import assert from 'node:assert'
import makeNavigationRouter from '../../lib/navigation-router.js'
import stateRouterFactory from '../../index.js'
import makeFakeWindow from './fake-window.js'
import mockRenderFn from './renderer-mock.js'

export default function getTestState(t, renderFn, options) {
	const window = makeFakeWindow()
	const hashRouter = makeNavigationRouter({ window })
	const stateRouter = stateRouterFactory(renderFn || mockRenderFn, `body`, { router: hashRouter,
		throwOnError: false, ...options })

	stateRouter.addState({
		name: `dummy`,
		route: `/dummy`,
		data: {},
		template: null,
		activate: () => assert.fail(`dummy route was called`),
	})

	return {
		hashRouter,
		stateRouter,
		location: hashRouter.location,
		window,
	}
}
