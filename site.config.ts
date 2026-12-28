import { defineSiteConfig } from 'valaxy'
import { isBeianMode } from './config/beian'

export default defineSiteConfig({
  redirects: { useVueRouter: true },
  lang: 'zh-CN',
  timezone: 'Asia/Shanghai',
  title: '云游君的小站',
  subtitle: 'All at sea.',
  description: '希望能成为一个有趣的人',
  author: {
    name: '云游君',
    email: 'me@yunyoujun.cn',
    link: 'https://www.yunyoujun.cn',
    avatar: '/images/avatar.webp',
    status: {
      emoji: '☁️',
      message: '希望能创作出可以成为他人回忆的事物',
    },
  },
  url: 'https://www.yunyoujun.cn',
  mediumZoom: { enable: true },
  social: [
    ...(!isBeianMode
      ? [
          {
            name: 'RSS',
            link: '/atom.xml',
            icon: 'i-ri-rss-line',
            color: 'orange',
          },
          {
            name: 'QQ 群 1050458482',
            link: 'http://qm.qq.com/cgi-bin/qm/qr?_wv=1027&k=Znfp7iGZpYjAJLIUlB6lEK-b9taKuK0h&authKey=OjWij7kKhi%2Bvc8JsHVdYm9Q8pBIF4tClK8ulupn28MTZ8jDyPhZWCB8q7K7u9PTT&noverify=0&group_code=1050458482',
            icon: 'i-ri-qq-line',
            color: '#12B7F5',
          },
        ]
      : []),
    {
      name: 'GitHub',
      link: 'https://github.com/YunYouJun',
      icon: 'i-ri-github-line',
      color: '#6e5494',
    },
    {
      name: '微博',
      link: 'https://weibo.com/jizhideyunyoujun',
      icon: 'i-ri-weibo-line',
      color: '#E6162D',
    },
    {
      name: '豆瓣',
      link: 'https://www.douban.com/people/yunyoujun/',
      icon: 'i-ri-douban-line',
      color: '#007722',
    },
    {
      name: '网易云音乐',
      link: 'https://music.163.com/#/user/home?id=247102977',
      icon: 'i-ri-netease-cloud-music-line',
      color: '#C20C0C',
    },
    {
      name: '知乎',
      link: 'https://www.zhihu.com/people/yunyoujun/',
      icon: 'i-ri-zhihu-line',
      color: '#0084FF',
    },
    {
      name: '哔哩哔哩',
      link: 'https://space.bilibili.com/1579790',
      icon: 'i-ri-bilibili-line',
      color: '#FF8EB3',
    },
    {
      name: '微信公众号',
      link: 'https://cos.yunle.fun/images/wx-mp-yunyoujun-scan-search-standard.webp',
      icon: 'i-ri-wechat-2-line',
      color: '#1AAD19',
    },
    {
      name: 'Twitter',
      link: 'https://twitter.com/YunYouJun',
      icon: 'i-ri-twitter-line',
      color: '#1da1f2',
    },
    ...(!isBeianMode
      ? [
          {
            name: 'Telegram Channel',
            link: 'https://t.me/elpsycn',
            icon: 'i-ri-telegram-line',
            color: '#0088CC',
          },
        ]
      : []),
    {
      name: 'E-Mail',
      link: 'mailto:me@yunyoujun.cn',
      icon: 'i-ri-mail-line',
      color: '#8E71C1',
    },
    {
      name: 'Travelling',
      link: 'https://www.travellings.cn/go.html',
      icon: 'i-ri-train-line',
      color: 'var(--va-c-text)',
    },
  ],

  sponsor: {
    enable: !isBeianMode,
    title: '我很可爱，请给我钱！',
    methods: [
      {
        name: '支付宝',
        url: 'https://cdn.yunyoujun.cn/img/donate/alipay-qrcode.jpg',
        color: '#00A3EE',
        icon: 'i-ri-alipay-line',
      },
      {
        name: 'QQ 支付',
        url: 'https://cdn.yunyoujun.cn/img/donate/qqpay-qrcode.png',
        color: '#12B7F5',
        icon: 'i-ri-qq-line',
      },
      {
        name: '微信支付',
        url: 'https://cdn.yunyoujun.cn/img/donate/wechatpay-qrcode.jpg',
        color: '#2DC100',
        icon: 'i-ri-wechat-pay-line',
      },
    ],
  },

  search: {
    enable: !isBeianMode,
    provider: 'fuse',
  },

  fuse: {
    pattern: isBeianMode ? 'pages/.beian-search-disabled/**/*.md' : undefined,
  },

  comment: {
    enable: !isBeianMode,
    lazy: true,
  },

  statistics: {
    enable: true,
  },

  encrypt: {
    enable: true,
  },
})
