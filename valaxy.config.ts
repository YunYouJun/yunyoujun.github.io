import type { UserThemeConfig } from 'valaxy-theme-yun'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineValaxyConfig } from 'valaxy'

import { addonComponents } from 'valaxy-addon-components'
import { addonGirls } from 'valaxy-addon-girls'
import { addonWaline } from 'valaxy-addon-waline'
import { addonYunleComments } from 'valaxy-addon-yunle-comments'
import { isBeianMode } from './config/beian'

const useYunleComments = process.env.VITE_COMMENTS_PROVIDER !== 'waline'
const yunleCommentSectionPath = fileURLToPath(new URL('./components/YunleCommentSection.vue', import.meta.url))

const safelist = [
  'i-ri-home-line',
  'i-ri-article-line',
  'i-ri-book-open-line',
  'i-ri-code-box-line',
  'i-ri-flask-line',

  'i-ri-qq-line',
  'i-ri-share-line',
  'i-ri-sticky-note-line',
  'i-ri-tools-line',
  'i-ri-wechat-pay-line',
  'i-ri-alipay-line',
  'i-ri-bowl-line',
  'i-ri-film-line',
]
const colors = ['purple', 'green', 'blue', 'dark']
colors.forEach((c) => {
  safelist.push(...[
    `border-${c}-300`,
    `text-${c}-600`,
    `hover:bg-${c}-600`,
    `dark:text-${c}-300`,
    `focus:ring-${c}-300`,
  ])
})

/**
 * User Config
 * do not use export const
 */
export default defineValaxyConfig<UserThemeConfig> ({
  theme: 'yun',

  modules: {
    rss: {
      enable: true,
      fullText: false,
    },
  },

  unocss: {
    safelist,
  },

  addons: [
    addonComponents(),
    addonGirls(),
    // Valaxy resolves an addon's style.css only when the addon is registered.
    useYunleComments
      ? addonYunleComments({
          spaceKey: process.env.VITE_COMMENTS_SPACE_KEY || 'blog:yunyoujun',
          baseUrl: process.env.VITE_COMMENTS_API_BASE || undefined,
          enable: !isBeianMode,
        })
      : addonWaline({
          serverURL: 'https://waline.yunyoujun.cn',
          // Use HTTPS directly to avoid a cross-origin redirect in local previews.
          cdn: 'https://unpkg.com/',
          // pageview: true,
          comment: !isBeianMode,
        }),
  ],

  vue: {
    isCustomElement: [
      (tag: string) => ['meting-js'].includes(tag),
    ],
  },

  ...(useYunleComments
    ? {
        vite: {
          plugins: [
            {
              name: 'yunle-comments-swap',
              enforce: 'pre',
              load(id: string) {
                if (id.replace(/\\/g, '/').endsWith('/valaxy-theme-yun/components/YunComment.vue')) {
                  return [
                    `<script setup lang="ts">`,
                    `import YunleCommentSection from ${JSON.stringify(yunleCommentSectionPath)}`,
                    `</script>`,
                    `<template><YunleCommentSection /></template>`,
                  ].join('\n')
                }
                return null
              },
            },
          ],
        },
      }
    : {}),
})
