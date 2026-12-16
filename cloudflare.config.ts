import { bindings, defineConfig, triggers } from 'cf/config'

export default defineConfig({
  accountId: 'c50226f9c0209f536f431996c521f7c9',
  worker: {
    name: 'langliu-blog',
    compatibilityDate: '2026-10-11',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/worker.ts',
    observability: {
      enabled: true,
      headSamplingRate: 1,
    },
    domains: ['liulang.si'],
    triggers: [
      triggers.scheduled({
        schedule: '* * * * *',
      }),
    ],
    env: {
      SITE_URL: bindings.text('https://liulang.si'),
      EMDASH_SITE_URL: bindings.text('https://liulang.si'),
      DB: bindings.d1({
        name: 'langliu-blog',
        id: '0c313563-02e8-4a84-8335-8fd6e28ac38e',
      }),
      SESSION: bindings.kv({
        id: 'b8ba4b25a7954ea7a6a04709203807e8',
      }),
      MEDIA: bindings.r2({
        name: 'langliu-blog-media',
      }),
    },
  },
})
