import http from "http";

const continenteStore = `
  <html><body>
    <button id="CybotCookiebotDialogBodyLevelButtonCustomize" onclick="this.hidden = true; document.querySelector('#CybotCookiebotDialogBodyButtonDecline').hidden = false">Personalizar</button>
    <button id="CybotCookiebotDialogBodyButtonDecline" hidden onclick="this.hidden = true">Rejeitar todos</button>
    <form action="/continente/pesquisa/">
      <input id="input-custom-label-search" name="q" type="search" />
    </form>
    <div class="product-grid"></div>
    <h1></h1>
    <input class="add-to-cart-quantity" type="number" min="1" value="1" hidden />
    <button class="js-add-to-cart-button" hidden>Adicionar</button>
    <div class="minicart-total">
      <button class="minicart-link">Carrinho</button>
      <span class="minicart-quantity"></span>
    </div>
    <div id="minicart-products-container" hidden></div>
    <script>
      const query = new URLSearchParams(location.search).get('q');
      const cart = JSON.parse(sessionStorage.getItem('cart') || '[]');
      const count = document.querySelector('.minicart-quantity');
      const contents = document.querySelector('#minicart-products-container');
      const add = document.querySelector('.js-add-to-cart-button');
      const quantity = document.querySelector('.add-to-cart-quantity');
      const updateCount = () => { count.textContent = new Set(cart).size; };
      updateCount();
      if (query && location.pathname.endsWith('/pesquisa/')) {
        for (const name of [query, query + ' alternative']) {
          const tile = document.createElement('div');
          tile.className = 'ct-pdp-link';
          const link = document.createElement('a');
          link.href = '/continente/produto?q=' + encodeURIComponent(name);
          const title = document.createElement('h2');
          title.textContent = name;
          link.append(title);
          tile.append(link);
          document.querySelector('.product-grid').append(tile);
        }
      }
      if (query && location.pathname.endsWith('/produto')) {
        const name = query[0].toUpperCase() + query.slice(1);
        document.querySelector('h1').textContent = query;
        add.hidden = false;
        add.onclick = () => setTimeout(() => {
          cart.push(name);
          sessionStorage.setItem('cart', JSON.stringify(cart));
          updateCount();
          quantity.hidden = false;
        }, 100);
        quantity.onchange = () => {
          const updated = cart.filter(item => item !== name).concat(Array(Number(quantity.value)).fill(name));
          cart.splice(0, cart.length, ...updated);
          sessionStorage.setItem('cart', JSON.stringify(cart));
          updateCount();
        };
      }
      document.querySelector('.minicart-link').onclick = () => {
        contents.replaceChildren(...Array.from(new Set(cart), name => {
          const item = document.createElement('div');
          const title = document.createElement('p');
          title.className = 'ct-minicart-name';
          title.textContent = name;
          const field = document.createElement('input');
          field.className = 'add-to-cart-quantity';
          field.value = cart.filter(entry => entry === name).length;
          item.append(title, field);
          return item;
        }));
        contents.hidden = false;
      };
    </script>
  </body></html>
`;

/**
 * Starts an embedded HTTP server serving deterministic storefront fixtures
 * with intentionally distinct DOM structures for multi-website validation.
 */
export function startTestServer(
  port = 4100
): Promise<{ server: http.Server; baseUrl: string }> {
  const routes: Record<string, string> = {
    "/continente/": continenteStore,
    "/continente/pesquisa/": continenteStore,
    "/continente/produto": continenteStore,
    "/website-a/": `
      <html><body>
        <h1>Website A Store</h1>
        <input placeholder="Search products" onkeydown="if(event.key==='Enter'){document.getElementById('results').innerHTML='<div data-testid=\\'search-result-item\\'>Result: '+this.value+'</div>'}" />
        <div id="results"></div>
      </body></html>
    `,
    "/website-a/product": `
      <html><body>
        <h1>Website A Product</h1>
        <button onclick="document.getElementById('cart').innerHTML='<div data-testid=\\'cart-item\\'>Laptop Pro</div>'">Add to Cart</button>
        <div id="cart"></div>
      </body></html>
    `,
    "/website-a/contact": `<html><body><h1>Contact A</h1></body></html>`,

    "/website-b/": `
      <html><body>
        <h1>Website B Market</h1>
        <label for="search-box">Find item</label>
        <input id="search-box" type="text" />
        <button id="btn-find" onclick="document.getElementById('grid').innerHTML='<div class=\\'catalog-card\\'>'+document.getElementById('search-box').value+'</div>'">Go</button>
        <div id="grid"></div>
      </body></html>
    `,
    "/website-b/items/featured": `
      <html><body>
        <h1>Website B Featured Item</h1>
        <div class="product-actions">
          <button class="add-button" onclick="document.getElementById('banner').textContent='Item added'">Put in Basket</button>
        </div>
        <div class="other-actions">
          <button class="add-button">Duplicate Outside Scope</button>
        </div>
        <div id="banner"></div>
      </body></html>
    `,
    "/website-b/help": `<html><body><h1>Help B</h1></body></html>`,

    "/website-c/": `<html><body><h1>Website C Shop</h1></body></html>`,
    "/website-c/shop/item": `
      <html><body>
        <h1>Website C Offer</h1>
        <section id="offer">
          <button data-action="buy" onclick="document.getElementById('bag-status').textContent='In bag: 1'">Order Item</button>
        </section>
        <div id="bag-status">In bag: 0</div>
      </body></html>
    `
  };

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const html = routes[urlPath];
      if (!html) {
        res.writeHead(404, { "Content-Type": "text/html" });
        res.end("<html><body><h1>404 Not Found</h1></body></html>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort =
        typeof address === "object" && address ? address.port : port;
      resolve({ server, baseUrl: `http://127.0.0.1:${actualPort}` });
    });
  });
}

