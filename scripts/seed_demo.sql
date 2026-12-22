INSERT INTO events (service, method, endpoint, status_code, duration_ms, occurred_at)
SELECT 'arama-servisi', 'GET', '/search', 200,
       CASE WHEN g <= 98 THEN 90 + (g % 20) ELSE 10000 END,
       now() - (g || ' seconds')::interval
FROM generate_series(1, 100) AS g;

INSERT INTO events (service, method, endpoint, status_code, duration_ms, occurred_at)
SELECT 'arama-servisi', 'GET', '/products', 200,
       290 + (g % 20),
       now() - (g || ' seconds')::interval
FROM generate_series(1, 100) AS g;
