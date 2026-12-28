import duckdb as d
d.sql("SET threads=6; SET s3_region='us-west-2'; SET memory_limit='1GB'")
path='s3://overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/*'
d.sql(f"""COPY (SELECT id,names.primary as name, taxonomy.primary as kind,basic_category,confidence, operating_status,phones[1] as phone, websites[1] as website,addresses[1] as addr, sources, bbox.xmin as lon,bbox.ymin as lat
FROM read_parquet('{path}') WHERE bbox.xmin BETWEEN -74.05 AND -73.47 AND bbox.ymin BETWEEN 40.56 AND 41.38
AND (basic_category='cafe' OR regexp_matches(taxonomy.primary,'coffee|cafe|cowork|co_work|shared_office') OR regexp_matches(lower(names.primary),'cowork|co-working|regus|industrious|serendipity labs|wework'))
) TO 'data/overture-stage.json' (FORMAT JSON, ARRAY true)""")
