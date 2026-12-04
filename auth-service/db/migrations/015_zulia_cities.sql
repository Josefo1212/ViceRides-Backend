-- 015_zulia_cities.sql — catálogo geográfico inicial: Zulia (Venezuela)
--
-- Idempotente y solo hacia adelante (Art. 2.1). Asegura la entidad federal
-- Zulia y sus ciudades/municipios principales para el registro de usuarios.
-- No altera el esquema de db/init.sql.

INSERT INTO entidad_federal (nombre)
VALUES ('Zulia')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO ciudad (entidad_federal_id, nombre)
SELECT ef.id, ciudad.nombre
FROM entidad_federal ef
CROSS JOIN (
  VALUES
    ('El Toro'),
    ('San Timoteo'),
    ('Cabimas'),
    ('Encontrados'),
    ('San Carlos del Zulia'),
    ('Pueblo Nuevo-El Chivo'),
    ('La Concepción'),
    ('Casigua-El Cubo'),
    ('Concepción'),
    ('Ciudad Ojeda'),
    ('Machiques'),
    ('San Rafael de El Moján'),
    ('Maracaibo'),
    ('Los Puertos de Altagracia'),
    ('Sinamaica'),
    ('Villa del Rosario'),
    ('San Francisco'),
    ('Santa Rita'),
    ('Tía Juana'),
    ('Bobures'),
    ('Bachaquero')
) AS ciudad(nombre)
WHERE ef.nombre = 'Zulia'
ON CONFLICT (entidad_federal_id, nombre) DO NOTHING;
