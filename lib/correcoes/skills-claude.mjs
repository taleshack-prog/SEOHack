// Correção do guia "Como instalar skills no Claude" (hacktechfarm.com.br),
// aprovada pelo Tales em 31/12/2026 para revisão antes de republicar.
//
// Fontes conferidas em 31/12/2026:
//   Claude.ai   https://support.claude.com/en/articles/12512180-use-skills-in-claude
//   Claude Code https://code.claude.com/docs/en/skills
// Os menus mudam: ao revisar este texto no futuro, confira de novo nas duas.

export const SLUG_SKILLS = 'como-instalar-skills-no-claude-guia-passo-a-passo';

export const CORRECAO_SKILLS = {
  title: 'Como instalar skills no Claude e no Claude Code (passo a passo)',
  description: 'Passo a passo para instalar skills no Claude.ai (envio do ZIP em Plugins) e no '
    + 'Claude Code (pasta ~/.claude/skills), com a estrutura do SKILL.md e os erros mais comuns.',
  summary: 'No Claude.ai, a skill entra como ZIP em Plugins > Add > Upload plugin, inclusive no '
    + 'plano grátis. No Claude Code, basta salvar a pasta em ~/.claude/skills/. Veja os passos e os erros comuns.',
  corpo: [
    {
      inicio: '**Resposta curta:** no Claude.ai, compacte a pasta da skill em ZIP e envie em '
        + '**Plugins > Add > Upload plugin**. No Claude Code, salve a pasta da skill em '
        + '`~/.claude/skills/` (vale para todos os projetos) ou em `.claude/skills/` dentro do '
        + 'projeto. Funciona também no plano grátis do Claude.ai, com a execução de código ligada. '
        + 'Os passos detalhados estão abaixo.',
    },
    {
      secao: 'Onde Instalar Skills: Claude.ai, Claude Code e API',
      texto: `Skills rodam em três lugares: na interface web e nos apps do Claude.ai, voltados para quem trabalha por conversa; no Claude Code, a ferramenta de linha de comando pensada para fluxos de desenvolvimento dentro de um projeto de código; e na API da Anthropic, para quem integra o Claude em sistemas próprios.

A diferença prática aparece no tipo de skill que faz sentido instalar. No Claude.ai, skills tendem a ser orientadas a texto e raciocínio: formatar documentos, seguir um estilo de escrita, aplicar um checklist de revisão. No Claude Code, skills costumam estar amarradas à estrutura de um repositório: convenções de commit, padrões de code review, scripts de setup que o modelo deve conhecer antes de sugerir mudanças.

Existem também skills prontas, distribuídas por terceiros ou pela própria Anthropic, e skills customizadas, que você escreve do zero a partir de um SKILL.md próprio. As prontas economizam tempo de configuração; as customizadas dão controle total sobre o comportamento do modelo.

O formato é o mesmo nos dois ambientes: uma pasta com um arquivo SKILL.md dentro. O que muda é como ela entra. No Claude.ai, a pasta vai compactada em ZIP pelo menu Plugins. No Claude Code, a pasta é copiada para um diretório que a ferramenta já vigia.`,
    },
    {
      secao: 'Pré-requisitos Antes de Instalar uma Skill',
      texto: `Antes de instalar, confira estes pontos. Eles evitam erro de envio e a skill "fantasma" que aparece na lista mas não carrega.

- **Execução de código ligada no Claude.ai.** Skills funcionam nos planos Free, Pro, Max, Team e Enterprise, mas dependem da execução de código. Nos planos individuais, ligue em **Settings > Capabilities**, na opção **Code execution and file creation** (em algumas versões da interface ela aparece como **Create and edit files**). No Team e no Enterprise, quem administra a organização pode ter desligado o envio de skills pelos usuários; se a opção de envio não aparecer, fale com essa pessoa. Detalhes na [central de ajuda do Claude](https://support.claude.com/en/articles/12512180-use-skills-in-claude).

- **Claude Code instalado**, para quem vai usar skills dentro de um projeto de código. A instalação está documentada em [code.claude.com/docs](https://code.claude.com/docs).

- **A skill em mãos:** uma pasta com o arquivo SKILL.md e, se houver, os arquivos de apoio que ele cita. Pode ser um pacote pronto, baixado de um lugar confiável, ou uma skill que você escreveu seguindo a estrutura da seção mais abaixo.`,
    },
    {
      secao: 'Passo a Passo: Instalando uma Skill no Claude.ai',
      texto: `1. Confira se a execução de código está ligada em **Settings > Capabilities** (veja os pré-requisitos).
2. Compacte a pasta da skill em um arquivo ZIP. O nome da pasta deve ser igual ao nome da skill, e o SKILL.md precisa estar dentro dela.
3. No menu lateral do Claude.ai, clique em **Plugins** (ou abra claude.ai/plugins).
4. Clique em **Add** e depois em **Upload plugin**.
5. Escolha o arquivo ZIP. A skill aparece em **Your plugins**.
6. Abra uma conversa nova e peça uma tarefa que a skill resolve. O Claude usa a skill quando o pedido combina com a descrição que está no SKILL.md.

Se a sua tela ainda mostra **Customize** no menu lateral em vez de Plugins, o caminho é **Customize > Skills**, botão **+**, **Create skill** e **Upload a skill**. A Anthropic muda a posição desses botões de tempos em tempos, então, se nada disso aparecer, procure "Use skills in Claude" na central de ajuda.

Para confirmar que deu certo, a melhor prova é o resultado: peça a tarefa e veja se a resposta segue as regras da skill (formato, tom, checklist). Se não seguir, revise a descrição no SKILL.md, que é o que o Claude lê para decidir quando usar a skill.`,
    },
    {
      secao: 'Passo a Passo: Instalando uma Skill no Claude Code (CLI)',
      texto: `No Claude Code, instalar uma skill é colocar a pasta dela no lugar certo. Não há comando de instalação.

1. Escolha onde a skill vai valer:
   - **Para todos os seus projetos:** \`~/.claude/skills/nome-da-skill/SKILL.md\`
   - **Só para um projeto:** \`.claude/skills/nome-da-skill/SKILL.md\`, dentro da pasta do projeto. Se você versionar essa pasta no Git, quem trabalha no mesmo repositório recebe a skill junto.
2. Copie a pasta da skill para esse lugar. No terminal, para uma skill pessoal:

\`\`\`bash
mkdir -p ~/.claude/skills
cp -r nome-da-skill ~/.claude/skills/
\`\`\`

3. Não precisa reiniciar. O Claude Code acompanha essas pastas e carrega a skill nova na sessão aberta. Se ela não aparecer, rode \`/reload-skills\`.
4. Confira digitando \`/skills\`: a lista mostra as skills que você instalou. Para usar, peça a tarefa normalmente ou chame a skill direto com \`/nome-da-skill\` no início da mensagem.`,
    },
    {
      secao: 'Estrutura de uma Skill: SKILL.md e Metadados',
      texto: `Um SKILL.md tem duas partes: um bloco de metadados no topo, entre linhas \`---\`, e o corpo de instruções, que é o texto que o Claude vai seguir. No bloco de metadados, o campo mais importante é a **description**: é por ela que o Claude decide quando usar a skill. O **name** define o nome da skill (e o comando \`/nome\` no Claude Code); se ficar de fora, vale o nome da pasta.

Um esqueleto para fixar a ideia:

\`\`\`markdown
---
name: revisor-de-contratos
description: Revisa cláusulas de contrato de prestação de serviço e aponta riscos. Use quando eu pedir para revisar ou analisar um contrato.
---

# Instruções

Ao receber um contrato, identifique:
1. Cláusulas de rescisão e seus prazos
2. Multas e penalidades
3. Responsabilidades de cada parte

Responda sempre em tópicos, citando o número da cláusula analisada.
\`\`\`

Erros de formatação comuns: esquecer uma das linhas \`---\` que abrem e fecham os metadados, deixar a descrição em branco ou vaga demais (o Claude não sabe quando acionar a skill) e, no Claude.ai, enviar um ZIP cuja pasta tem nome diferente do nome da skill.`,
    },
    {
      secao: 'Erros Comuns e Como Resolver',
      texto: `A maioria dos problemas de instalação cai em quatro categorias:

**A skill não aparece.** No Claude Code, confira o caminho: o arquivo precisa estar em \`nome-da-skill/SKILL.md\` dentro de \`~/.claude/skills/\` ou \`.claude/skills/\`, e não solto na pasta skills. Depois rode \`/reload-skills\`. No Claude.ai, confira se a execução de código está ligada em Settings > Capabilities e recarregue a página.

**O envio do ZIP falha no Claude.ai.** As causas mais comuns são ZIP acima do limite de tamanho, nome da pasta diferente do nome da skill, SKILL.md ausente e caracteres inválidos no nome ou na descrição.

**Duas skills com o mesmo nome.** No Claude Code, a skill pessoal (\`~/.claude/skills/\`) vence a do projeto. Se a skill do projeto parece ignorada, veja se não existe uma pessoal com o mesmo nome e renomeie uma delas.

**A skill carrega, mas o Claude não usa.** Quase sempre é a descrição. Reescreva dizendo o que a skill faz e em que tipo de pedido ela deve entrar. No Claude Code, você pode testar chamando direto com \`/nome-da-skill\`.

Se depois de duas ou três tentativas a skill continuar instável, apague a pasta (ou remova a skill em Plugins, no Claude.ai) e instale de novo a partir de uma cópia limpa.`,
    },
    {
      secao: 'Preciso de um plano pago para instalar skills?',
      texto: 'Não. Skills funcionam também no plano grátis do Claude.ai, desde que a execução de código '
        + 'esteja ligada em Settings > Capabilities. Pro, Max, Team e Enterprise também têm skills; nas '
        + 'organizações, quem administra pode desligar o envio de skills pelos usuários.',
    },
    {
      secao: 'Como sei se uma skill foi instalada corretamente?',
      texto: 'No Claude Code, digite /skills e procure o nome dela na lista; se não estiver lá, rode '
        + '/reload-skills. No Claude.ai, ela aparece em Your plugins. Nos dois casos, a prova final é '
        + 'pedir a tarefa e ver se a resposta segue as regras do SKILL.md.',
    },
    {
      secao: 'Posso criar minha própria skill do zero?',
      texto: 'Sim. Crie uma pasta com o nome da skill e, dentro dela, um SKILL.md com uma descrição clara '
        + 'e as instruções. No Claude Code, copie a pasta para ~/.claude/skills/; no Claude.ai, compacte '
        + 'em ZIP e envie em Plugins > Add > Upload plugin.',
    },
  ],
};
