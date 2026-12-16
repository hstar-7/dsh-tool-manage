import { clientConfig, hostConfig } from './build/index.js'

export default [hostConfig(), clientConfig({ extra: { noExternal: ['markdown-it'] } })]
