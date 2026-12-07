# Mr. Dandelion

The original Android platformer, ported to a static website. The browser version uses the original maps, sprites, music, and sound effects for all 63 levels in Summer, Autumn, and Winter.

## Play locally

From this directory, run:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in a modern browser. The game loads its maps over HTTP. This development preview runs directly from the source files.

Drag with the mouse or a finger and release to blow the seed along the path you drew. Collect coins and land on the patch marked **Fertile soil**. Collecting several coins from the same gust increases their point value. The Winter timer starts with your first gust. Progress and best scores are saved in the current browser.

## Static hosting

Build the production site with Node.js 24 and npm.

```sh
npm ci
npm run build
```

The build writes minified HTML, CSS, and JavaScript to `dist/`, along with the original browser assets. Serve the contents of that directory from any static web host. All asset paths work from a subdirectory.

GitHub Actions builds the same directory on pushes to `main` and stores it as the `dandelion-site` artifact. GitHub Free supports GitHub Pages for public repositories. A private personal repository requires GitHub Pro to use Pages. [GitHub Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
