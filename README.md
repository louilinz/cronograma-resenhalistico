# Cronograma Resenhalístico

Planejador visual e colaborativo de **Resenhas** (viagens, encontros a dois, passeios e fins de semana) no estilo **Google Agenda**, construído em **HTML + CSS + JS puro** (zero build, pronto para **GitHub Pages**) seguindo fielmente o design system **[Dynamics UI](https://github.com/louilinz/dynamics-ui)** (`0px` de borda arredondada, alto contraste preto no branco, `Segoe UI` e cor de destaque customizável).

## Segurança & Colaboração em Tempo Real (Google Login + Supabase)

- **Zero acesso anônimo (`anon` revogado):** ninguém sem autenticação consegue ler ou gravar dados no banco.
- **Isolamento por Sala (Row Level Security):** cada usuário vê apenas as salas das quais é **Dono** ou nas quais entrou por **Link de Convite** (`?convite=<token>`). Você pode manter salas 100% separadas (por exemplo, uma sala só com seu namorado e outra sala com o grupo de amigos).
- **Gestão de Acesso:** o dono da sala vê todos os participantes conectados, pode remover membros ou **invalidar o link antigo** gerando um novo token a qualquer momento.
- **Proteção de Cota:** limite de tamanho por sala (`2 MB` no Postgres) e limite de salas por conta.

## Estrutura do Projeto

```text
├── index.html           # Aplicação principal (Top Bar, Agenda, Banco de Rolês e Modais)
├── dynamics-ui.css      # Design system base Dynamics UI
├── cronograma.css       # Extensão Dynamics UI para grade horária, Modo Foco e cartões arrastáveis
├── app.js               # Lógica da agenda (Dia/Semana/Mês, Modo Foco, Drag & Drop, Redimensionar, Galeria)
├── sync.js              # Login com Google (Supabase Auth), Salas Privadas, Convites e Realtime
└── supabase-setup.sql   # Referência da estrutura de banco e RLS aplicada no Supabase
```
