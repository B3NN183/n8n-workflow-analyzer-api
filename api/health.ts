export const config = {
  runtime: 'edge',
};

export default function handler(): Response {
  return new Response(
    JSON.stringify({ status: 'ok', service: 'n8n-workflow-analyzer', version: '1.0.0' }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    }
  );
}
