!macro customHeader
  BrandingText "今日买 · 个人商品比价与到手价助手"
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "欢迎安装「今日买」"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_WELCOMEPAGE_TEXT "个人商品比价与真实到手价助手$\r$\n$\r$\n• 三平台并排搜同款，一眼看清最低到手价$\r$\n• AI 选购助手、历史走势防坑与价保退差$\r$\n• 登录态与数据全程仅保存在本机$\r$\n$\r$\n点击「下一步」选择安装路径并开始安装。"
  !insertmacro MUI_PAGE_WELCOME
!macroend
