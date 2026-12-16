# Theatre Scripter 0.9.7 para navegador (iPad)

Esta é a versão 0.9.7 do Theatre Scripter (Paulo Altafim Sound Design) adaptada para rodar no
Safari do iPad, sem instalar nada. A interface e o importador de roteiro são os mesmos do app
de Mac. Só foi trocada a parte que dependia do macOS.

## Melhorias em relação ao app original

- **Colunas à mão (duetos, solo + coro)**: clique com o botão direito numa caixa (no iPad, segure o
  dedo nela) e escolha "▥ Pôr em colunas a partir daqui…". Na janela, toque em 1, 2, 3 ou 4 para
  escolher a coluna de cada caixa e em "fim aqui" na última caixa do trecho. Dá para escolher de 2 a 4
  colunas e dar um título a cada uma. Se houver várias caixas selecionadas, a janela já abre com elas.
  Num trecho que já está em colunas, o menu mostra "▥ Editar colunas…" e "Desfazer colunas".
  Ctrl+Z desfaz. O código fica em `columns.js`.
- **Segurar o dedo no iPad** abre o mesmo menu do botão direito (ocultar, selecionar, colunas).
- **Apple Pencil no modo show**: caneta (vermelha, azul, verde), marca-texto, borracha e desfazer.
  Os traços ficam presos às caixas do roteiro e são guardados no próprio iPad. O código fica em
  `pencil.js`.

- **Ocultar caixas com o botão direito**: clique com o botão direito em qualquer caixa do roteiro
  e escolha "Ocultar esta caixa". Se a caixa já estiver oculta, a opção é "Mostrar no roteiro".
  Com várias caixas selecionadas, aparece "Ocultar as N caixas selecionadas". Ctrl+Z desfaz.
  O botão "⋯" de cada caixa agora fica sempre visível, um pouco apagado.
- **Duas colunas (duetos, solo + coro)**: o importador agora reconhece os nomes com número de VCA
  na frente ("8 F'S", "1+2+7 MAX, BARRABAS E M'S", "3 SHIRLEY PAQUETE"). Antes, nesses casos, as
  duas colunas eram juntadas linha a linha. A mudança está em `py/runner.py`.

## Como colocar no ar (GitHub Pages, de graça)

1. No GitHub, crie um repositório (por exemplo `theatre-scripter-web`) ou use o
   `theatre-scripter`, numa pasta `docs/`.
2. Envie **todo o conteúdo desta pasta**, mantendo as subpastas `vendor/` e `py/`. O
   `.nojekyll` precisa ir junto.
3. Abra **Settings → Pages**. Em "Source", escolha "Deploy from a branch", depois a branch
   `main` e a pasta `/ (root)` ou `/docs`.
4. Em um ou dois minutos o endereço aparece, algo como
   `https://SEU-USUARIO.github.io/theatre-scripter-web/`.
5. No iPad, abra esse endereço no Safari e use **Compartilhar → Adicionar à Tela de Início**.
   Ele passa a abrir como um app.

Abrir o `index.html` direto com dois cliques não funciona: o app precisa ser aberto por um endereço
`http://`.

## Como rodar no Windows (sem instalar nada)

1. Clique com o botão direito no `.zip` e escolha **Extrair Tudo…**. Não rode de dentro do zip.
2. Na pasta extraída, dê dois cliques em **`Abrir no Windows.bat`**.
3. Se o Windows avisar que o arquivo veio da internet, clique em **Mais informações → Executar
   assim mesmo**.
4. Uma janela preta se abre e o Chrome (ou o navegador padrão) abre em `http://localhost:8765`.
5. Deixe a janela preta aberta enquanto estiver usando o app. Fechar a janela desliga o app.

## O que mudou em relação ao app de Mac

| Parte | No Mac | No navegador |
|---|---|---|
| Interface | Tauri (WebView) | A mesma interface, sem alterações de tela |
| Importar PDF | sidecar Python + PyMuPDF | O **mesmo código Python do importador** roda no navegador (Pyodide). Quem lê o PDF é o pdf.js (`extract.js`), que entrega os dados no formato do PyMuPDF (`py/pymupdf_shim.py`) |
| Exportar/Imprimir PDF | Typst | Gerado no navegador com pdf-lib (`exportpdf.js`), seguindo os modelos `roteiro.typ` e `snapshots.typ`. Imprimir também gera o PDF; para imprimir, abra o arquivo e use Compartilhar → Imprimir |
| Salvar projeto | arquivo .tscript | Baixa o .tscript (no iPad vai para Arquivos → Downloads) |
| Abrir projeto | menu/recentes | "Abrir Projeto" escolhe o .tscript. Não há lista de recentes |

### Limitações

- **Anotações à mão (Apple Pencil)**: o app de Mac lê com o reconhecimento de texto do macOS
  (Vision). No navegador elas são ignoradas.
- **Arrastar o PDF para a janela**: não funciona. Use "Importar roteiro (PDF)".
- **Fontes no PDF exportado**: o PDF usa Helvetica, Times ou Courier, conforme a família
  escolhida nos estilos. Fontes personalizadas caem numa dessas três.
- **Diagramação do PDF exportado**: é muito parecida com a do Typst, mas não idêntica.
- **Primeira importação**: baixa o motor Python (~10 MB, de cdn.jsdelivr.net), então pode
  levar uns 10 a 30 s. Depois ele fica no cache.
- **Internet**: precisa de internet para baixar o motor de importação.

## Arquivos

- `index.html`, `app.js`, `app.css`, `assets/`: a interface original 0.9.7 (extraída do .app), com pequenos
  ajustes para o navegador (diálogos, escolher/salvar arquivos, exportar PDF).
- `bridge.js`: faz o papel do Tauri/sidecar (comandos `import_pdf`, `export_pdf` etc.).
- `extract.js`: leitura do PDF (pdf.js) no formato "rawdict" do PyMuPDF.
- `exportpdf.js`: os modelos de PDF (Roteiro de som e Snapshots).
- `py/modules.json`: o bytecode original (Python 3.12) do `roteiro_sidecar` 0.9.7.
- `columns.js`: criar, editar e desfazer colunas.
- `pencil.js`: Apple Pencil no modo show.
- `py/pymupdf_shim.py`, `py/runner.py`: o substituto do PyMuPDF e o carregador.
- `vendor/`: pdf.js 6.2.108 (build legacy) e pdf-lib.
