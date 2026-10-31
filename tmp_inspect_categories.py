import sqlite3
from collections import Counter

con = sqlite3.connect(r"A:\Github\data\midas.sqlite3")
cur = con.cursor()
print("tables", [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()])
cols = cur.execute("PRAGMA table_info(investment_transactions)").fetchall()
print("txn cols", cols)
counts = cur.execute(
    "SELECT COALESCE(category, ''), COUNT(*) FROM investment_transactions WHERE amount < 0 GROUP BY 1 ORDER BY 2 DESC"
).fetchall()
print("category counts", counts)
rows = cur.execute(
    """
    SELECT description, COUNT(*)
    FROM investment_transactions
    WHERE amount < 0 AND LOWER(COALESCE(category, '')) IN ('other', 'personal', '')
    GROUP BY description
    ORDER BY COUNT(*) DESC
    """
).fetchall()
print("other unique merchants", len(rows))
for desc, n in rows[:120]:
    print(f"{n:4} | {desc}")
