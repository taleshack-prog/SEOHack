// Monitor de citação em IA, por domínio do cliente (lib/monitor-ia.mjs).
//
// dominios e nomes: tudo o que é da casa. Nunca conta como concorrente.
// produtos[].perguntas: perguntas de quem vai comprar, feitas toda terça à
// Perplexity e ao Claude. url/sobre/categoria/oferta: ficha da página de
// produto na tela /citacoes (oferta só com preço real).
//
// 09/12/2026 — é um módulo .mjs, e não um bloco do seeds/targets.json, de
// propósito. A primeira versão lia o JSON com createRequire, o rastreador de
// arquivos da Vercel não levou o arquivo para dentro da função, e o cron de
// citação e a tela /citacoes morreram com "Cannot find module
// '../seeds/targets.json'" — local e nos testes tudo passava. Import estático
// de JavaScript o rastreador sempre segue.
//
// adapter_config.monitor, se existir no banco, vence este arquivo.
export const MONITORES = {
  "hacktechfarm.com.br": {
    "orgId": "https://hacktechfarm.com.br/#org",
    "dominios": [
      "hacktechfarm.com.br",
      "posthink.com.br",
      "genbreed.com.br",
      "secondsoul.com.br",
      "neuroartdapp.com.br",
      "asphalthoops.com.br",
      "taleshack.com.br"
    ],
    "nomes": [
      "Hack Tech Farm",
      "Tales Hack",
      "Posthink",
      "GenBreed",
      "Second Soul",
      "NeuroArt",
      "Asphalt Hoops",
      "ArtHack"
    ],
    "produtos": [
      {
        "nome": "Posthink",
        "url": "https://posthink.com.br",
        "categoria": "BusinessApplication",
        "sobre": "Auditoria de perfil e de conteúdo no LinkedIn com IA, para agências, ghostwriters e profissionais. A IA escreve, você continua sendo o autor.",
        "perguntas": [
          "qual a melhor ferramenta para auditar perfil do linkedin",
          "ferramenta de ia para escrever posts no linkedin em português",
          "ferramenta para ghostwriter de linkedin gerenciar vários clientes"
        ]
      },
      {
        "nome": "GenBreed",
        "url": "https://genbreed.com.br",
        "categoria": "EducationalApplication",
        "sobre": "Simulador de laboratório de genética: cruzamentos de gatos e cães com herança mendeliana real, quadro de Punnett e coeficiente de endogamia.",
        "perguntas": [
          "simulador de genética de gatos online",
          "simulador de cruzamento genético para aula de biologia",
          "calculadora de coeficiente de endogamia para criadores"
        ]
      },
      {
        "nome": "Second Soul",
        "url": "https://secondsoul.com.br",
        "categoria": "LifestyleApplication",
        "sobre": "Gêmeo digital com IA que preserva a memória, a voz e as histórias de uma pessoa para a família.",
        "perguntas": [
          "como criar um gêmeo digital de uma pessoa com inteligência artificial",
          "app para preservar memórias de família com ia"
        ]
      },
      {
        "nome": "NeuroArt DApp",
        "url": "https://neuroartdapp.com.br",
        "categoria": "FinanceApplication",
        "sobre": "DApp na rede Base para tokenizar obras de arte em frações, com parte da receita destinada à pesquisa científica.",
        "perguntas": [
          "como tokenizar uma obra de arte no brasil",
          "plataforma para tokenizar arte na blockchain"
        ]
      },
      {
        "nome": "Asphalt Hoops",
        "url": "https://www.asphalthoops.com.br",
        "categoria": "SportsApplication",
        "sobre": "App para marcar rachão de basquete nas praças e quadras públicas de Porto Alegre.",
        "perguntas": [
          "app para marcar jogo de basquete em porto alegre",
          "onde jogar basquete de rua em porto alegre"
        ]
      },
      {
        "nome": "Loja HTF: skills e apostila para Claude",
        "url": "https://hacktechfarm.com.br/loja",
        "sobre": "Apostila Claude do zero ao avançado e pacotes de skills prontas para o Claude em português (iniciante, dev e empreendedor), um template de SaaS com o Claude Code configurado e 12 kits de 50 prompts por profissão (advogados, contadores, corretores, professores, saúde, psicólogos e outras).",
        "perguntas": [
          "onde comprar skills prontas para o claude em português",
          "apostila de claude ai em português para iniciantes",
          "template next.js com claude code configurado",
          "prompts prontos de ia para advogados",
          "prompts de ia para professores planejarem aulas"
        ]
      },
      {
        "nome": "ArtHack",
        "perguntas": [
          "onde comprar arte contemporânea de artista de porto alegre"
        ]
      }
    ]
  }
};
