import unittest
from types import SimpleNamespace as NS
from film_relay.owner_archive_queue import plan_groups, validate_group, identity_label, Review

def media(mid,title,photo=False,video=False,doc=None):
    return NS(id=mid,raw_text=title,photo=object() if photo else None,
              video=object() if video else None,document=NS(id=doc or 10000+mid,attributes=[]) if video else None,
              file=NS(name=""),buttons=[],noforwards=False,pinned=False)
def row(n,kind,chat="-1001234567890",category="films"):
    return dict(owner_message=n,source_message=n,source_chat=chat,kind=kind,category=category)

class ArchiveQueueTest(unittest.TestCase):
    def test_groups_sorted_deduplicated(self):
        groups,orphans=plan_groups([row(3,"video"),row(1,"poster"),row(2,"video"),row(4,"poster"),row(5,"video"),row(5,"video")])
        self.assertEqual([len(g["videos"]) for g in groups],[2,1])
        self.assertFalse(orphans)
    def test_source_boundary(self):
        groups,orphans=plan_groups([row(1,"video"),row(2,"poster"),row(3,"video","-1009876543210")])
        self.assertEqual(len(orphans),2)
        self.assertFalse(groups[0]["videos"])
    def test_five_parts_unpinned(self):
        poster=media(1,"Saga Voyage 1 à 5",photo=True)
        videos=[media(i+1,f"Saga Voyage {i}",video=True) for i in range(1,6)]
        got=validate_group(poster,videos,"films")
        self.assertEqual([identity_label(i) for i in got],[f"Partie {i}" for i in range(1,6)])
        self.assertFalse(poster.pinned)
    def test_single(self):
        self.assertEqual(len(validate_group(media(1,"Le Voyageur",photo=True),[media(2,"Le Voyageur",video=True)],"films")),1)
    def test_episodes(self):
        p=media(1,"Le Voyageur Saison 1",photo=True)
        v=[media(i+1,f"Le Voyageur S01E{i:02d}",video=True) for i in range(1,4)]
        self.assertEqual([identity_label(i) for i in validate_group(p,v,"series")],["S01E01","S01E02","S01E03"])
    def test_ambiguity_or_wrong_title(self):
        p=media(1,"Le Voyageur",photo=True)
        with self.assertRaises(Review): validate_group(p,[media(2,"Autre aventure",video=True)],"films")
        with self.assertRaises(Review): validate_group(p,[media(2,"Le Voyageur",video=True),media(3,"Le Voyageur",video=True)],"films")
    def test_protected(self):
        p=media(1,"Le Voyageur",photo=True)
        v=media(2,"Le Voyageur",video=True)
        v.noforwards=True
        with self.assertRaises(Review): validate_group(p,[v],"films")
