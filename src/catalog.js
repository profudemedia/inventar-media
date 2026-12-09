import { supabase } from './supabase.js';

// Everything the borrowing screen needs, in one load: categories, models that
// are not retired, and the units that are available right now.
export async function loadAvailable() {
  const [categories, models, units] = await Promise.all([
    supabase.from('categories').select('id, name, sort_order').order('sort_order').order('name'),
    supabase.from('models').select('id, category_id, name').eq('retired', false).order('name'),
    supabase.from('units').select('id, model_id, inventory_code, serial_number, current_condition')
      .eq('status', 'disponibil').order('inventory_code'),
  ]);
  const error = categories.error || models.error || units.error;
  if (error) throw error;

  // Natural order for codes: SONCAM2 before SONCAM10.
  const byCode = new Intl.Collator('ro', { numeric: true }).compare;
  return {
    categories: categories.data,
    models: models.data,
    units: units.data.sort((a, b) => byCode(a.inventory_code, b.inventory_code)),
  };
}
