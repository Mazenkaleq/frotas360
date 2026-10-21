export const config = {
  runtime: 'edge',
};

export default async function handler(req: Request) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Método não permitido' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json();
    const accountId = process.env.VITE_CF_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
    const databaseId = process.env.VITE_CF_DATABASE_ID || process.env.CF_DATABASE_ID;
    const apiToken = process.env.VITE_CF_API_TOKEN || process.env.CF_API_TOKEN;

    if (!accountId || !databaseId || !apiToken) {
      return new Response(
        JSON.stringify({ error: 'Credenciais Cloudflare D1 ausentes no servidor da Vercel.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

    const response = await fetch(cfUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = await response.json();
    return new Response(JSON.stringify(data), {
      status: response.status,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Erro interno no proxy D1' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    });
  }
}
