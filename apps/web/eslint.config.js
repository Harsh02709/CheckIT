import globals from 'globals'
import js from '@eslint/js'
import react from 'eslint-plugin-react'
import hooks from 'eslint-plugin-react-hooks'
export default [{
  files:['**/*.{js,mjs,jsx}'],
  plugins:{react,'react-hooks':hooks},
  languageOptions: {
    globals:{...globals.browser,...globals.node,__STATIC__:'readonly'},
    parserOptions:{ecmaFeatures:{jsx:true}}
  },
  rules:{...js.configs.recommended.rules,...hooks.configs.recommended.rules,'react/jsx-uses-vars':'error','react/jsx-key':'error'}
}]
