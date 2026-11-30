-- Add Mini to the existing vehicle catalog with shared make-level trims.
BEGIN;

INSERT INTO public.car_makes (name, slug)
VALUES ('Mini', 'mini')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.car_models (make_id, name, slug)
SELECT make.id, model.name, replace(lower(model.name), ' ', '-')
FROM public.car_makes AS make
CROSS JOIN unnest(ARRAY[
  'Aceman', 'Clubman', 'Clubvan', 'Convertible', 'Cooper', 'Countryman',
  'Cooper Convertible', 'Coupe', 'Electric Cooper', 'Electric Countryman',
  'Electric Hatch', 'Hatch', 'Paceman', 'Roadster'
]) AS model(name)
WHERE make.slug = 'mini'
ON CONFLICT (make_id, slug) DO NOTHING;

INSERT INTO public.car_trims (model_id, name, is_shared, sort_order)
SELECT model.id, trim.name, true, trim.position::integer - 1
FROM public.car_models AS model
JOIN public.car_makes AS make ON make.id = model.make_id
CROSS JOIN unnest(ARRAY[
  'C', 'Classic', 'Cooper D', 'Cooper S', 'Cooper SD', 'Cooper SE',
  'Exclusive', 'John Cooper Works', 'One', 'S', 'Sport'
]) WITH ORDINALITY AS trim(name, position)
WHERE make.slug = 'mini'
  AND model.slug IN (
    'aceman', 'clubman', 'clubvan', 'convertible', 'cooper', 'countryman',
    'cooper-convertible', 'coupe', 'electric-cooper', 'electric-countryman',
    'electric-hatch', 'hatch', 'paceman', 'roadster'
  )
ON CONFLICT (model_id, name) DO NOTHING;

COMMIT;
