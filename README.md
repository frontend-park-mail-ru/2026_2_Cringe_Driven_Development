<h1 align="center">Cellestial</h1>

![Главная страница Cellestial со списком блокнотов](.github/assets/cellestial-home.png)

<div align="center">

Фронтенд аналога Google Colab от команды «Cringe Driven Development»

[![Сервис cellestial.ru](https://img.shields.io/badge/cellestial.ru-7A5AF8?style=for-the-badge&logo=googlechrome&logoColor=white)](https://cellestial.ru)
[![Презентация](https://img.shields.io/badge/Презентация-B45309?style=for-the-badge&logo=googleslides&logoColor=white)](https://cellestial-app.github.io/presentation)
[![Организация на GitHub](https://img.shields.io/badge/Организация-24292F?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Cringe-Driven-Development-Team)
[![Доска задач](https://img.shields.io/badge/Доска_задач-1F6FEB?style=for-the-badge&logo=github&logoColor=white)](https://github.com/orgs/Cringe-Driven-Development-Team/projects/1)
[![Макеты в Figma](https://img.shields.io/badge/Макеты-F24E1E?style=for-the-badge&logo=figma&logoColor=white)](https://www.figma.com/design/7iaVDGiwzQk2vZIB5ogVlq/Colab)
[![Документация](https://img.shields.io/badge/Документация-5C73E7?style=for-the-badge&logo=vitepress&logoColor=white)](https://docs.cellestial.ru/documentation/)
[![Контракт API](https://img.shields.io/badge/Контракт_API-85EA2D?style=for-the-badge&logo=openapiinitiative&logoColor=black)](docs/api-contract.md)
[![Бэкенд](https://img.shields.io/badge/Бэкенд-00ADD8?style=for-the-badge&logo=go&logoColor=white)](https://github.com/Cringe-Driven-Development-Team/backend)
[![Инфраструктура](https://img.shields.io/badge/Инфраструктура-1D63ED?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/Cringe-Driven-Development-Team/infra)

</div>

## Навигация

- 🚀 Начало работы
  - [Запуск проекта](docs/local-development.md)
  - [Проверки перед PR](docs/local-development.md#проверки-перед-pr)
- 📚 Документация
  - [Локальная разработка](docs/local-development.md)
  - [Контракт API](docs/api-contract.md)
  - [CI и выкатка](docs/release.md)
  - [Демо на GitHub Pages](https://github.com/Cringe-Driven-Development-Team/frontend/blob/demo-pages/docs/demo.md) — в ветке `demo-pages`
  - [Статусы задач и восстановление после выкатки](docs/release.md#статусы-задач-и-восстановление)
  - [Архитектура проекта](https://docs.cellestial.ru/documentation/architecture/)
- 🛠 Разработка
  - [Клиент](apps/client)
  - [BFF](apps/bff)
  - [Схемы API](packages/schemas)
  - [Наши npm-пакеты](#наши-npm-пакеты)
  - <a id="как-работать-с-задачами"></a>[Правила работы с задачами](docs/local-development.md#как-работать-с-задачами)
  - [Инструкции для агентов](AGENTS.md)

## Наши npm-пакеты

| Пакет | Назначение | npm | Исходники |
| --- | --- | :---: | :---: |
| <img src=".github/assets/packages/react.png" width="20" align="center" alt="">&nbsp; [react](https://www.npmjs.com/package/@cdd-team/react) | Компоненты, JSX и хуки | ![Версия @cdd-team/react](https://img.shields.io/npm/v/@cdd-team/react?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники react на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/react) |
| <img src=".github/assets/packages/zustand.png" width="20" align="center" alt="">&nbsp; [zustand](https://www.npmjs.com/package/@cdd-team/zustand) | Управление состоянием | ![Версия @cdd-team/zustand](https://img.shields.io/npm/v/@cdd-team/zustand?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники zustand на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/zustand) |
| <img src=".github/assets/packages/tanstack.png" width="20" align="center" alt="">&nbsp; [router](https://www.npmjs.com/package/@cdd-team/router) | Маршрутизация по образцу TanStack Router | ![Версия @cdd-team/router](https://img.shields.io/npm/v/@cdd-team/router?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники router на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/router) |
| <img src=".github/assets/packages/clsx.svg" width="20" align="center" alt="">&nbsp; [clsx](https://www.npmjs.com/package/@cdd-team/clsx) | Сборка строки CSS-классов | ![Версия @cdd-team/clsx](https://img.shields.io/npm/v/@cdd-team/clsx?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники clsx на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/clsx) |
| <img src=".github/assets/packages/http-client.svg" width="20" align="center" alt="">&nbsp; [http-client](https://www.npmjs.com/package/@cdd-team/http-client) | Типизированные HTTP-запросы | ![Версия @cdd-team/http-client](https://img.shields.io/npm/v/@cdd-team/http-client?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники http-client на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/http-client) |
| <img src=".github/assets/packages/serialize-javascript.svg" width="20" align="center" alt="">&nbsp; [serialize-javascript](https://www.npmjs.com/package/@cdd-team/serialize-javascript) | Безопасная вставка JSON в HTML | ![Версия @cdd-team/serialize-javascript](https://img.shields.io/npm/v/@cdd-team/serialize-javascript?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники serialize-javascript на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/serialize-javascript) |
| <img src=".github/assets/packages/vite.svg" width="20" align="center" alt="">&nbsp; [vite-plugin-bff-html](https://www.npmjs.com/package/@cdd-team/vite-plugin-bff-html) | HTML от BFF с поддержкой HMR | ![Версия @cdd-team/vite-plugin-bff-html](https://img.shields.io/npm/v/@cdd-team/vite-plugin-bff-html?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники vite-plugin-bff-html на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/vite-plugin-bff-html) |
| <img src=".github/assets/packages/vite.svg" width="20" align="center" alt="">&nbsp; [vite-plugin-mkcert](https://www.npmjs.com/package/@cdd-team/vite-plugin-mkcert) | Локальный HTTPS для Vite | ![Версия @cdd-team/vite-plugin-mkcert](https://img.shields.io/npm/v/@cdd-team/vite-plugin-mkcert?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники vite-plugin-mkcert на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/vite-plugin-mkcert) |
| <img src=".github/assets/packages/oxc.svg" width="20" align="center" alt="">&nbsp; [oxlint-plugin-jsdoc](https://www.npmjs.com/package/@cdd-team/oxlint-plugin-jsdoc) | Проверка JSDoc в Oxlint | ![Версия @cdd-team/oxlint-plugin-jsdoc](https://img.shields.io/npm/v/@cdd-team/oxlint-plugin-jsdoc?label=&color=7455df) | [<img src=".github/assets/packages/github.svg" width="20" alt="Исходники oxlint-plugin-jsdoc на GitHub">](https://github.com/Cringe-Driven-Development-Team/frontend-packages/tree/main/packages/oxlint-plugin-jsdoc) |

## Команда

<table>
  <thead>
    <tr>
      <th>🎨 Frontend + Design</th>
      <th>⚙️ DevOps</th>
      <th colspan="2">🗄️ Backend</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center">
        <a href="https://github.com/ManInTheCoat"><img src=".github/assets/team/ManInTheCoat.png" width="80" height="80" alt="Аватар: Ерофей Гаранин"></a><br>
        <a href="https://github.com/ManInTheCoat">Ерофей Гаранин</a>
      </td>
      <td align="center">
        <a href="https://github.com/iRedTea"><img src=".github/assets/team/iRedTea.png" width="80" height="80" alt="Аватар: Денис Истратов"></a><br>
        <a href="https://github.com/iRedTea">Денис Истратов</a>
      </td>
      <td align="center">
        <a href="https://github.com/GrayMouse9"><img src=".github/assets/team/GrayMouse9.png" width="80" height="80" alt="Аватар: Дарья Шпакова"></a><br>
        <a href="https://github.com/GrayMouse9">Дарья Шпакова</a>
      </td>
      <td align="center">
        <a href="https://github.com/MrDuckVC"><img src=".github/assets/team/MrDuckVC.png" width="80" height="80" alt="Аватар: Валентин Кунев"></a><br>
        <a href="https://github.com/MrDuckVC">Валентин Кунев</a>
      </td>
    </tr>
  </tbody>
</table>

### Менторы

<table>
  <thead>
    <tr>
      <th>💻 Frontend</th>
      <th>🗄️ Backend</th>
      <th>🎨 UX</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center">
        <a href="https://github.com/YarikMix"><img src=".github/assets/team/YarikMix.png" width="80" height="80" alt="Аватар: Ярослав Михалёв"></a><br>
        <a href="https://github.com/YarikMix">Ярослав Михалёв</a>
      </td>
      <td align="center">
        <a href="https://github.com/blackHATred"><img src=".github/assets/team/blackHATred.png" width="80" height="80" alt="Аватар: Александр Батовкин"></a><br>
        <a href="https://github.com/blackHATred">Александр Батовкин</a>
      </td>
      <td align="center">
        <a href="https://t.me/dewon_d"><img src=".github/assets/team/dewon_d.png" width="80" height="80" alt="Аватар: Дарья Ченцова"></a><br>
        <a href="https://t.me/dewon_d">Дарья Ченцова</a>
      </td>
    </tr>
  </tbody>
</table>

<img src=".github/assets/footer-wave.svg" width="100%" alt="">
