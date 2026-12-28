import commonjs from '@rollup/plugin-commonjs'
import resolve from '@rollup/plugin-node-resolve'

export default {
	input: `./test/browser/helpers/page-bundle.js`,
	output: {
		file: `./test/browser/build/page-bundle.js`,
		format: `iife`,
		sourcemap: true,
	},
	plugins: [
		commonjs(),
		resolve({
			browser: true,
		}),
	],
}
