import { clientConfig, hostConfig } from './build/index.ts'

export default [hostConfig(), clientConfig({ extra: { noExternal: ['markdown-it'] } })]
