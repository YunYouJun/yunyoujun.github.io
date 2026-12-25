// import 'valaxy'

// declare module 'valaxy' {
//   /**
//    * extend post
//    */
//   interface Post {
//     test: string
//   }
// }

declare interface Window {
  __DEV__: boolean
  $pageData: any
}

declare module 'valaxy-addon-*'

declare module 'unplugin-vue-components' {
  export interface ComponentResolver {
    type: 'component' | 'directive'
    resolve: (name: string) => any
  }
}
