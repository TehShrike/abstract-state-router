// The entry point of the bundle that the browser tests load into the page

import makeStateRouter from '../../../index.js'
import makeNavigationRouter from '../../../lib/navigation-router.js'

// Templates are HTML strings. A child state renders into its parent's <ui-view> element.
const makeRenderer = () => ({
	async render({ template, element }) {
		element.innerHTML = template
		return element
	},
	async destroy(element) {
		element.innerHTML = ``
	},
	async getChildElement(element) {
		return element.querySelector(`ui-view`)
	},
})

window.asrTest = {
	makeStateRouter,
	makeNavigationRouter,
	makeRenderer,
}
