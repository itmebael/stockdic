import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  const key = Deno.env.get('ROBOFLOW_API_KEY')?.trim();
  if (!key) return reply({ error: 'Receipt reader is not configured on the server.' }, 503);
  if (Number(request.headers.get('content-length')) > 11 * 1024 * 1024) return reply({ error: 'Photo is too large.' }, 413);
  let path: string | null = null;
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const storage = admin.storage.from('clinic-dr');
  try {
    const form = await request.formData();
    const image = form.get('image');
    const clinic = String(form.get('clinic'));
    if (!(image instanceof File) || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || image.size < 1 || image.size > 10485760 || !/^[0-9a-f-]{36}$/.test(clinic)) {
      return reply({ error: 'Choose a JPG, PNG or WebP up to 10 MB and a valid clinic.' }, 400);
    }
    const { data, error } = await admin.from('stock_clinics').select('id').eq('id', clinic).maybeSingle();
    if (error || !data) return reply({ error: 'Choose a registered clinic.' }, 400);
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.type];
    path = `${clinic}/scan-${crypto.randomUUID()}.${extension}`;
    const upload = await storage.upload(path, image, { contentType: image.type, upsert: false });
    if (upload.error) throw new Error('Could not prepare photo for reading.');
    const signed = await storage.createSignedUrl(path, 180);
    if (signed.error) throw new Error('Could not prepare photo URL.');
    const response = await fetch('https://serverless.roboflow.com/bael/workflows/custom-workflow-7', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Hosted workflow authentication uses api_key in the server-side JSON body.
      body: JSON.stringify({ api_key: key, inputs: { image: { type: 'url', value: signed.data.signedUrl } } }),
      signal: AbortSignal.timeout(90000),
    });
    if (response.status === 401 || response.status === 403) {
      return reply({ error: 'Roboflow rejected the server API key. Check ROBOFLOW_API_KEY is a private API key for the bael workspace with access to custom-workflow-7.' }, 502);
    }
    if (!response.ok) return reply({ error: `Receipt workflow failed (${response.status}). Please retry or review manually.` }, 502);
    return reply({ result: await response.json() });
  } catch {
    return reply({ error: 'Could not read receipt. Please retry or enter the details manually.' }, 502);
  } finally {
    if (path) await storage.remove([path]);
  }
});
