/**
 * Worker-only synthetic vocabulary for the languages offered by the name dictionaries.
 * Product names and descriptions are complete phrases: never join a random adjective
 * to a translated noun, since agreement and word order differ between languages.
 * Countries sharing a language share this neutral vocabulary; this is not a regional
 * address, company, or occupation dictionary. Those generators keep their catalog pools.
 */
import { SAMPLE_DATA_CATALOG } from './sampleDataCatalog.js';

const entries = value => Object.freeze(value.split('|'));
const mergeEntries = (catalog, additions) => {
    const seen = new Set();
    return Object.freeze([...catalog, ...additions.split('|')].filter(value => {
        const key = value.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }));
};
const vocabulary = (words, adjectives, products, descriptions, catalog = null) => Object.freeze({
    words: entries(words), adjectives: entries(adjectives),
    products: catalog ? mergeEntries(catalog.products, products) : entries(products),
    descriptions: catalog ? mergeEntries(catalog.descriptions, descriptions) : entries(descriptions),
});

const LANGUAGES = Object.freeze({
    en: vocabulary(
        'project|garden|river|morning|workshop|journey|notebook|harbor|market|forest|studio|library',
        'clear|practical|reliable|simple|bright|quiet|flexible|durable|compact|balanced|useful|thoughtful',
        'Wireless mouse|Desk organizer|Travel backpack|Stainless steel bottle|Paper notebook|Project planner|Inventory software|Team chat service|Online training course|Maintenance toolkit|Desk lamp|Digital gift card'
        + '|Digital receipt organizer|Appointment booking service|Invoice automation service|Accessibility audit session|Audio transcription package|Shared meeting room pass|Reusable shipping envelope|Water quality test kit|Community workshop voucher|Book repair toolkit|Remote tutoring session|Equipment inspection service',
        'Ready for everyday use.|Keep project notes in one place.|Designed for small teams.|Review progress before publishing.|Organize deliveries with clear schedules.|A practical choice for shared workspaces.|Store important files with care.|Plan the next step with confidence.|Track stock without extra paperwork.|Set aside time for learning.|Prepare the workspace for a fresh start.|Check the details before confirming an order.'
        + '|The appointment includes a confirmation and a reminder.|The invoice records each service as a separate line item.|The reusable packaging can be returned at the next delivery.|Participants receive the materials before the workshop.|The inspection report includes the recorded measurements.|The booking reserves a room for the selected time window.|Customer preferences remain available for the next visit.|The trial includes a guided setup session.|The repair request lists the affected equipment and symptoms.|The document is ready for review by the project owner.|The subscription can be renewed after the current period.|The pickup instructions include the collection reference.',
        // Retain the original rich English domains; localizing must not shrink them.
        SAMPLE_DATA_CATALOG,
    ),
    vi: vocabulary(
        'dự án|khu vườn|dòng sông|buổi sáng|xưởng|hành trình|sổ tay|bến cảng|khu chợ|khu rừng|phòng làm việc|thư viện',
        'rõ ràng|thiết thực|đáng tin cậy|đơn giản|tươi sáng|yên tĩnh|linh hoạt|bền bỉ|nhỏ gọn|cân bằng|hữu ích|chu đáo',
        'Chuột không dây|Khay sắp xếp bàn làm việc|Ba lô du lịch|Bình nước thép không gỉ|Sổ tay giấy|Sổ lập kế hoạch dự án|Phần mềm quản lý kho|Dịch vụ trò chuyện nhóm|Khóa học trực tuyến|Bộ dụng cụ bảo trì|Đèn bàn|Thẻ quà tặng điện tử|Bàn phím cơ|Giá đỡ màn hình|Túi đựng máy tính|Tai nghe Bluetooth|Thảm tập yoga|Hộp cơm giữ nhiệt|Cân nhà bếp|Bộ dụng cụ làm vườn|Đèn cắm trại|Ô gấp|Gói bảo trì thiết bị|Dịch vụ sao lưu dữ liệu'
        + '|Phần mềm lưu biên nhận điện tử|Dịch vụ đặt lịch hẹn|Dịch vụ tự động lập hóa đơn|Buổi đánh giá khả năng tiếp cận|Gói chuyển âm thanh thành văn bản|Thẻ sử dụng phòng họp chung|Phong bì giao hàng tái sử dụng|Bộ kiểm tra chất lượng nước|Phiếu tham gia hội thảo cộng đồng|Bộ dụng cụ sửa sách|Buổi học trực tuyến với gia sư|Dịch vụ kiểm định thiết bị',
        'Sẵn sàng cho nhu cầu sử dụng hằng ngày.|Lưu ghi chú dự án ở cùng một nơi.|Được thiết kế cho các nhóm nhỏ.|Kiểm tra tiến độ trước khi xuất bản.|Sắp xếp việc giao hàng theo lịch trình rõ ràng.|Lựa chọn thiết thực cho không gian làm việc chung.|Lưu trữ các tệp quan trọng một cách cẩn thận.|Tự tin lên kế hoạch cho bước tiếp theo.|Theo dõi hàng tồn kho mà không cần thêm giấy tờ.|Dành thời gian để học hỏi.|Chuẩn bị không gian làm việc cho một khởi đầu mới.|Kiểm tra thông tin trước khi xác nhận đơn hàng.|Đơn hàng đã được kiểm tra và đóng gói cẩn thận.|Lịch nhắc giúp bạn không bỏ lỡ công việc quan trọng.|Thông tin khách hàng được cập nhật sau cuộc hẹn.|Bản báo cáo tóm tắt kết quả làm việc trong tuần.|Hỗ trợ lập kế hoạch ngân sách cho từng dự án.|Sắp xếp đồ dùng hằng ngày để dễ tìm khi cần.|Tài liệu hướng dẫn giải thích rõ từng bước thực hiện.|Kiểm tra chất lượng trước khi bàn giao thiết bị.|Yêu cầu hỗ trợ đã được chuyển đến nhóm phụ trách.|Buổi đào tạo có các bài tập thực hành cho người mới.|Danh sách công việc được chia theo mức độ ưu tiên.|Bản sao lưu đã được tạo sau lần cập nhật gần nhất.'
        + '|Lịch hẹn bao gồm thông báo xác nhận và lời nhắc.|Hóa đơn ghi riêng từng dịch vụ theo từng dòng.|Bao bì tái sử dụng có thể được trả lại vào lần giao hàng sau.|Người tham gia nhận tài liệu trước buổi hội thảo.|Báo cáo kiểm định kèm theo các số đo đã ghi nhận.|Lượt đặt phòng giữ chỗ trong khung giờ đã chọn.|Các tùy chọn của khách hàng được lưu cho lần ghé thăm tiếp theo.|Gói dùng thử bao gồm một buổi hướng dẫn thiết lập.|Yêu cầu sửa chữa nêu rõ thiết bị và dấu hiệu hư hỏng.|Tài liệu đã sẵn sàng để chủ dự án xem xét.|Gói đăng ký có thể được gia hạn sau khi kết thúc kỳ hiện tại.|Hướng dẫn nhận hàng bao gồm mã tham chiếu lấy hàng.',
    ),
    fr: vocabulary(
        'projet|jardin|rivière|matin|atelier|voyage|carnet|port|marché|forêt|studio|bibliothèque',
        'clair|pratique|fiable|simple|lumineux|calme|souple|durable|compact|équilibré|utile|soigné',
        'Souris sans fil|Organiseur de bureau|Sac à dos de voyage|Bouteille en acier inoxydable|Carnet en papier|Agenda de projet|Logiciel de gestion des stocks|Service de messagerie pour équipes|Formation en ligne|Trousse de maintenance|Lampe de bureau|Carte cadeau numérique'
        + '|Clavier mécanique|Support pour écran|Sacoche pour ordinateur portable|Casque Bluetooth|Tapis de yoga|Boîte à repas isotherme|Balance de cuisine|Kit d’outils de jardinage|Lanterne de camping|Parapluie pliant|Forfait d’entretien du matériel|Service de sauvegarde de données',
        'Prêt pour un usage quotidien.|Gardez les notes du projet au même endroit.|Conçu pour les petites équipes.|Vérifiez les progrès avant la publication.|Organisez les livraisons selon un calendrier clair.|Un choix pratique pour les espaces de travail partagés.|Conservez les fichiers importants avec soin.|Planifiez la prochaine étape en toute confiance.|Suivez les stocks sans paperasse supplémentaire.|Réservez du temps pour apprendre.|Préparez votre espace de travail pour un nouveau départ.|Vérifiez les détails avant de confirmer une commande.'
        + '|La commande a été vérifiée et emballée avec soin.|Les rappels vous aident à ne pas oublier les tâches importantes.|Les coordonnées du client ont été mises à jour après le rendez-vous.|Le rapport résume le travail de la semaine.|Prévoyez un budget pour chaque projet.|Rangez les objets du quotidien pour les retrouver facilement.|Le guide explique clairement chaque étape.|Vérifiez la qualité avant de remettre le matériel.|La demande d’assistance a été transmise à l’équipe responsable.|La formation propose des exercices pratiques pour les débutants.|Les tâches sont classées par ordre de priorité.|Une sauvegarde a été créée après la dernière mise à jour.',
    ),
    de: vocabulary(
        'Projekt|Garten|Fluss|Morgen|Werkstatt|Reise|Notizbuch|Hafen|Markt|Wald|Atelier|Bibliothek',
        'klar|praktisch|zuverlässig|einfach|hell|ruhig|flexibel|langlebig|kompakt|ausgewogen|nützlich|durchdacht',
        'Kabellose Maus|Schreibtisch-Organizer|Reiserucksack|Trinkflasche aus Edelstahl|Notizbuch aus Papier|Projektplaner|Software zur Lagerverwaltung|Chatdienst für Teams|Onlinekurs|Wartungswerkzeug|Schreibtischlampe|Digitaler Geschenkgutschein'
        + '|Mechanische Tastatur|Monitorständer|Laptoptasche|Bluetooth-Kopfhörer|Yogamatte|Isolierte Lunchbox|Küchenwaage|Gartenwerkzeugset|Campinglaterne|Taschenschirm|Wartungsplan für Geräte|Dienst zur Datensicherung',
        'Bereit für den täglichen Gebrauch.|Bewahren Sie Projektnotizen an einem Ort auf.|Für kleine Teams entwickelt.|Prüfen Sie den Fortschritt vor der Veröffentlichung.|Organisieren Sie Lieferungen mit klaren Zeitplänen.|Eine praktische Wahl für gemeinsam genutzte Arbeitsplätze.|Bewahren Sie wichtige Dateien sorgfältig auf.|Planen Sie den nächsten Schritt mit Zuversicht.|Behalten Sie den Lagerbestand ohne zusätzlichen Papierkram im Blick.|Nehmen Sie sich Zeit zum Lernen.|Bereiten Sie den Arbeitsplatz für einen neuen Anfang vor.|Prüfen Sie die Angaben, bevor Sie eine Bestellung bestätigen.'
        + '|Die Bestellung wurde geprüft und sorgfältig verpackt.|Erinnerungen helfen Ihnen, wichtige Aufgaben nicht zu vergessen.|Die Kundendaten wurden nach dem Termin aktualisiert.|Der Bericht fasst die Arbeit der Woche zusammen.|Planen Sie ein Budget für jedes Projekt.|Ordnen Sie Alltagsgegenstände so, dass sie leicht zu finden sind.|Die Anleitung erklärt jeden Schritt verständlich.|Prüfen Sie die Qualität vor der Geräteübergabe.|Die Supportanfrage wurde an das zuständige Team weitergeleitet.|Die Schulung bietet praktische Übungen für Einsteiger.|Die Aufgaben sind nach Priorität geordnet.|Nach der letzten Aktualisierung wurde eine Sicherung erstellt.',
    ),
    es: vocabulary(
        'proyecto|jardín|río|mañana|taller|viaje|cuaderno|puerto|mercado|bosque|estudio|biblioteca',
        'claro|práctico|fiable|sencillo|luminoso|tranquilo|flexible|duradero|compacto|equilibrado|útil|cuidadoso',
        'Ratón inalámbrico|Organizador de escritorio|Mochila de viaje|Botella de acero inoxidable|Cuaderno de papel|Planificador de proyectos|Software de inventario|Servicio de chat para equipos|Curso de formación en línea|Kit de mantenimiento|Lámpara de escritorio|Tarjeta regalo digital'
        + '|Teclado mecánico|Soporte para monitor|Bolsa para portátil|Auriculares Bluetooth|Esterilla de yoga|Fiambrera térmica|Báscula de cocina|Juego de herramientas de jardinería|Linterna de camping|Paraguas plegable|Plan de mantenimiento de equipos|Servicio de copias de seguridad',
        'Listo para el uso diario.|Guarde las notas del proyecto en un solo lugar.|Diseñado para equipos pequeños.|Revise el progreso antes de publicar.|Organice las entregas con horarios claros.|Una opción práctica para espacios de trabajo compartidos.|Guarde los archivos importantes con cuidado.|Planifique el siguiente paso con confianza.|Controle las existencias sin papeleo adicional.|Reserve tiempo para aprender.|Prepare el espacio de trabajo para un nuevo comienzo.|Compruebe los detalles antes de confirmar un pedido.'
        + '|El pedido se ha revisado y embalado con cuidado.|Los recordatorios ayudan a no olvidar las tareas importantes.|Los datos del cliente se actualizaron después de la cita.|El informe resume el trabajo de la semana.|Planifique un presupuesto para cada proyecto.|Organice los objetos de uso diario para encontrarlos fácilmente.|La guía explica cada paso con claridad.|Compruebe la calidad antes de entregar el equipo.|La solicitud de asistencia se ha enviado al equipo responsable.|La formación incluye ejercicios prácticos para principiantes.|Las tareas están ordenadas por prioridad.|Se ha creado una copia de seguridad tras la última actualización.',
    ),
    pt: vocabulary(
        'projeto|jardim|rio|manhã|oficina|viagem|caderno|porto|mercado|floresta|estúdio|biblioteca',
        'claro|prático|fiável|simples|luminoso|tranquilo|flexível|duradouro|compacto|equilibrado|útil|cuidadoso',
        'Rato sem fios|Organizador de secretária|Mochila de viagem|Garrafa de aço inoxidável|Caderno de papel|Planeador de projetos|Software de gestão de inventário|Serviço de mensagens para equipas|Curso de formação online|Kit de manutenção|Candeeiro de secretária|Cartão de oferta digital'
        + '|Teclado mecânico|Suporte para monitor|Mala para computador portátil|Auscultadores Bluetooth|Tapete de ioga|Lancheira térmica|Balança de cozinha|Conjunto de ferramentas de jardinagem|Lanterna de campismo|Guarda-chuva dobrável|Plano de manutenção de equipamentos|Serviço de cópia de segurança de dados',
        'Pronto para o uso diário.|Guarde as notas do projeto num só lugar.|Concebido para pequenas equipas.|Verifique o progresso antes de publicar.|Organize as entregas com horários claros.|Uma escolha prática para espaços de trabalho partilhados.|Guarde os ficheiros importantes com cuidado.|Planeie o próximo passo com confiança.|Acompanhe o inventário sem documentação adicional.|Reserve tempo para aprender.|Prepare o espaço de trabalho para um novo começo.|Verifique os detalhes antes de confirmar uma encomenda.'
        + '|A encomenda foi verificada e embalada com cuidado.|Os lembretes ajudam a não esquecer tarefas importantes.|Os dados do cliente foram atualizados após a marcação.|O relatório resume o trabalho da semana.|Planeie um orçamento para cada projeto.|Organize os objetos do dia a dia para os encontrar facilmente.|O guia explica cada passo com clareza.|Verifique a qualidade antes da entrega do equipamento.|O pedido de apoio foi encaminhado para a equipa responsável.|A formação inclui exercícios práticos para principiantes.|As tarefas estão organizadas por ordem de prioridade.|Foi criada uma cópia de segurança após a última atualização.',
    ),
    it: vocabulary(
        'progetto|giardino|fiume|mattina|officina|viaggio|quaderno|porto|mercato|foresta|studio|biblioteca',
        'chiaro|pratico|affidabile|semplice|luminoso|tranquillo|flessibile|durevole|compatto|equilibrato|utile|curato',
        'Mouse senza fili|Organizer da scrivania|Zaino da viaggio|Borraccia in acciaio inossidabile|Quaderno di carta|Agenda per progetti|Software per la gestione delle scorte|Servizio di chat per gruppi di lavoro|Corso di formazione online|Kit di manutenzione|Lampada da scrivania|Carta regalo digitale'
        + '|Tastiera meccanica|Supporto per monitor|Borsa per computer portatile|Cuffie Bluetooth|Tappetino da yoga|Portapranzo termico|Bilancia da cucina|Set di attrezzi da giardinaggio|Lanterna da campeggio|Ombrello pieghevole|Piano di manutenzione delle attrezzature|Servizio di backup dei dati',
        'Pronto per l’uso quotidiano.|Conserva gli appunti del progetto in un unico posto.|Progettato per piccoli gruppi di lavoro.|Controlla i progressi prima della pubblicazione.|Organizza le consegne con orari chiari.|Una scelta pratica per gli spazi di lavoro condivisi.|Conserva con cura i file importanti.|Pianifica il prossimo passo con fiducia.|Tieni sotto controllo le scorte senza documenti aggiuntivi.|Dedica del tempo all’apprendimento.|Prepara lo spazio di lavoro per un nuovo inizio.|Controlla i dettagli prima di confermare un ordine.'
        + '|L’ordine è stato controllato e imballato con cura.|I promemoria aiutano a non dimenticare le attività importanti.|I dati del cliente sono stati aggiornati dopo l’appuntamento.|Il rapporto riassume il lavoro della settimana.|Prepara un budget per ogni progetto.|Organizza gli oggetti di uso quotidiano per trovarli facilmente.|La guida spiega ogni passaggio con chiarezza.|Controlla la qualità prima di consegnare le attrezzature.|La richiesta di assistenza è stata inoltrata al gruppo responsabile.|La formazione include esercizi pratici per principianti.|Le attività sono ordinate per priorità.|È stata creata una copia di backup dopo l’ultimo aggiornamento.',
    ),
    nl: vocabulary(
        'project|tuin|rivier|ochtend|werkplaats|reis|notitieboek|haven|markt|bos|atelier|bibliotheek',
        'helder|praktisch|betrouwbaar|eenvoudig|licht|rustig|flexibel|duurzaam|compact|evenwichtig|nuttig|zorgvuldig',
        'Draadloze muis|Bureau-organizer|Reisrugzak|Roestvrijstalen drinkfles|Papieren notitieboek|Projectplanner|Voorraadsoftware|Chatdienst voor teams|Onlinecursus|Onderhoudsset|Bureaulamp|Digitale cadeaubon'
        + '|Mechanisch toetsenbord|Monitorstandaard|Laptoptas|Bluetooth-hoofdtelefoon|Yogamat|Geïsoleerde lunchbox|Keukenweegschaal|Tuingereedschapsset|Campinglantaarn|Opvouwbare paraplu|Onderhoudsplan voor apparatuur|Dienst voor gegevensback-up',
        'Klaar voor dagelijks gebruik.|Bewaar projectnotities op één plek.|Ontworpen voor kleine teams.|Controleer de voortgang vóór publicatie.|Organiseer leveringen met duidelijke planningen.|Een praktische keuze voor gedeelde werkruimtes.|Bewaar belangrijke bestanden zorgvuldig.|Plan de volgende stap met vertrouwen.|Houd de voorraad bij zonder extra papierwerk.|Maak tijd vrij om te leren.|Bereid de werkplek voor op een nieuwe start.|Controleer de gegevens voordat u een bestelling bevestigt.'
        + '|De bestelling is gecontroleerd en zorgvuldig verpakt.|Herinneringen helpen u belangrijke taken niet te vergeten.|De klantgegevens zijn na de afspraak bijgewerkt.|Het verslag vat het werk van de week samen.|Stel voor elk project een budget op.|Berg dagelijkse spullen zo op dat ze gemakkelijk te vinden zijn.|De handleiding legt elke stap duidelijk uit.|Controleer de kwaliteit voordat u de apparatuur overdraagt.|Het ondersteuningsverzoek is doorgestuurd naar het verantwoordelijke team.|De training bevat praktische oefeningen voor beginners.|De taken zijn op prioriteit gerangschikt.|Na de laatste update is een back-up gemaakt.',
    ),
    pl: vocabulary(
        'projekt|ogród|rzeka|poranek|warsztat|podróż|notatnik|port|targ|las|pracownia|biblioteka',
        'jasny|praktyczny|niezawodny|prosty|świetlisty|spokojny|elastyczny|trwały|kompaktowy|zrównoważony|przydatny|staranny',
        'Mysz bezprzewodowa|Organizer na biurko|Plecak podróżny|Butelka ze stali nierdzewnej|Papierowy notatnik|Planer projektów|Oprogramowanie magazynowe|Komunikator dla zespołów|Kurs internetowy|Zestaw do konserwacji|Lampka biurkowa|Elektroniczna karta podarunkowa'
        + '|Klawiatura mechaniczna|Podstawka pod monitor|Torba na laptopa|Słuchawki Bluetooth|Mata do jogi|Termiczny pojemnik na lunch|Waga kuchenna|Zestaw narzędzi ogrodniczych|Latarnia kempingowa|Składany parasol|Plan konserwacji sprzętu|Usługa tworzenia kopii zapasowych',
        'Gotowe do codziennego użytku.|Przechowuj notatki z projektu w jednym miejscu.|Z myślą o małych zespołach.|Sprawdź postępy przed publikacją.|Organizuj dostawy według przejrzystego harmonogramu.|Praktyczny wybór do wspólnych przestrzeni pracy.|Starannie przechowuj ważne pliki.|Zaplanuj kolejny krok z pewnością siebie.|Kontroluj zapasy bez dodatkowych dokumentów.|Znajdź czas na naukę.|Przygotuj miejsce pracy na nowy początek.|Sprawdź szczegóły przed potwierdzeniem zamówienia.'
        + '|Zamówienie zostało sprawdzone i starannie zapakowane.|Przypomnienia pomagają pamiętać o ważnych zadaniach.|Dane klienta zaktualizowano po spotkaniu.|Raport podsumowuje pracę z całego tygodnia.|Zaplanuj budżet dla każdego projektu.|Uporządkuj przedmioty codziennego użytku, aby łatwo je znaleźć.|Instrukcja jasno opisuje każdy krok.|Sprawdź jakość przed przekazaniem sprzętu.|Zgłoszenie do pomocy technicznej przekazano właściwemu zespołowi.|Szkolenie obejmuje praktyczne ćwiczenia dla początkujących.|Zadania są uporządkowane według priorytetów.|Po ostatniej aktualizacji utworzono kopię zapasową.',
    ),
    sv: vocabulary(
        'projekt|trädgård|flod|morgon|verkstad|resa|anteckningsbok|hamn|marknad|skog|ateljé|bibliotek',
        'tydlig|praktisk|pålitlig|enkel|ljus|lugn|flexibel|hållbar|kompakt|balanserad|användbar|genomtänkt',
        'Trådlös mus|Skrivbordsorganisatör|Reseryggsäck|Vattenflaska i rostfritt stål|Anteckningsbok i papper|Projektplanerare|Programvara för lagerhantering|Chattjänst för team|Webbkurs|Underhållssats|Skrivbordslampa|Digitalt presentkort'
        + '|Mekaniskt tangentbord|Skärmstativ|Datorväska|Bluetooth-hörlurar|Yogamatta|Isolerad lunchlåda|Köksvåg|Trädgårdsverktygssats|Campinglykta|Hopfällbart paraply|Underhållsplan för utrustning|Tjänst för säkerhetskopiering',
        'Redo för daglig användning.|Samla projektanteckningar på ett ställe.|Utformat för små team.|Kontrollera framstegen före publicering.|Organisera leveranser med tydliga scheman.|Ett praktiskt val för gemensamma arbetsplatser.|Förvara viktiga filer med omsorg.|Planera nästa steg med tillförsikt.|Håll koll på lagret utan extra pappersarbete.|Avsätt tid för att lära dig något nytt.|Förbered arbetsplatsen för en ny start.|Kontrollera uppgifterna innan du bekräftar en beställning.'
        + '|Beställningen har kontrollerats och packats omsorgsfullt.|Påminnelser hjälper dig att komma ihåg viktiga uppgifter.|Kunduppgifterna uppdaterades efter mötet.|Rapporten sammanfattar veckans arbete.|Planera en budget för varje projekt.|Ordna vardagssaker så att de blir lätta att hitta.|Guiden förklarar varje steg tydligt.|Kontrollera kvaliteten innan utrustningen lämnas över.|Supportärendet har skickats vidare till ansvarigt team.|Utbildningen innehåller praktiska övningar för nybörjare.|Uppgifterna är sorterade efter prioritet.|En säkerhetskopia skapades efter den senaste uppdateringen.',
    ),
    tr: vocabulary(
        'proje|bahçe|nehir|sabah|atölye|yolculuk|defter|liman|pazar|orman|stüdyo|kütüphane',
        'açık|pratik|güvenilir|basit|aydınlık|sakin|esnek|dayanıklı|kompakt|dengeli|yararlı|özenli',
        'Kablosuz fare|Masa düzenleyici|Seyahat sırt çantası|Paslanmaz çelik su şişesi|Not defteri|Proje planlayıcısı|Stok yönetim yazılımı|Ekip sohbet hizmeti|Çevrim içi eğitim kursu|Bakım alet seti|Masa lambası|Dijital hediye kartı'
        + '|Mekanik klavye|Monitör standı|Dizüstü bilgisayar çantası|Bluetooth kulaklık|Yoga matı|Yalıtımlı yemek kutusu|Mutfak tartısı|Bahçe aletleri seti|Kamp feneri|Katlanır şemsiye|Ekipman bakım planı|Veri yedekleme hizmeti',
        'Günlük kullanıma hazır.|Proje notlarını tek bir yerde saklayın.|Küçük ekipler için tasarlandı.|Yayımlamadan önce ilerlemeyi gözden geçirin.|Teslimatları açık bir programa göre düzenleyin.|Ortak çalışma alanları için pratik bir seçim.|Önemli dosyaları özenle saklayın.|Bir sonraki adımı güvenle planlayın.|Ek evrak işi olmadan stokları takip edin.|Öğrenmek için zaman ayırın.|Yeni bir başlangıç için çalışma alanını hazırlayın.|Siparişi onaylamadan önce ayrıntıları kontrol edin.'
        + '|Sipariş kontrol edildi ve özenle paketlendi.|Hatırlatıcılar önemli görevleri unutmamanıza yardımcı olur.|Müşteri bilgileri randevudan sonra güncellendi.|Rapor, haftalık çalışmaları özetler.|Her proje için bir bütçe planlayın.|Günlük eşyaları kolayca bulabileceğiniz şekilde düzenleyin.|Kılavuz her adımı açıkça anlatır.|Ekipmanı teslim etmeden önce kaliteyi kontrol edin.|Destek talebi ilgili ekibe iletildi.|Eğitim, yeni başlayanlar için uygulamalı alıştırmalar içerir.|Görevler öncelik sırasına göre düzenlenmiştir.|Son güncellemeden sonra bir yedek oluşturuldu.',
    ),
    id: vocabulary(
        'proyek|taman|sungai|pagi|bengkel|perjalanan|buku catatan|pelabuhan|pasar|hutan|studio|perpustakaan',
        'jelas|praktis|andal|sederhana|cerah|tenang|fleksibel|tahan lama|ringkas|seimbang|berguna|cermat',
        'Mouse nirkabel|Tempat alat tulis meja|Ransel perjalanan|Botol baja tahan karat|Buku catatan kertas|Buku perencana proyek|Perangkat lunak persediaan|Layanan obrolan tim|Kursus pelatihan daring|Perangkat alat perawatan|Lampu meja|Kartu hadiah digital'
        + '|Keyboard mekanis|Dudukan monitor|Tas laptop|Headphone Bluetooth|Matras yoga|Kotak makan berinsulasi|Timbangan dapur|Set peralatan berkebun|Lentera kemah|Payung lipat|Paket pemeliharaan peralatan|Layanan pencadangan data',
        'Siap untuk penggunaan sehari-hari.|Simpan catatan proyek di satu tempat.|Dirancang untuk tim kecil.|Tinjau kemajuan sebelum menerbitkan.|Atur pengiriman dengan jadwal yang jelas.|Pilihan praktis untuk ruang kerja bersama.|Simpan berkas penting dengan hati-hati.|Rencanakan langkah berikutnya dengan yakin.|Pantau persediaan tanpa dokumen tambahan.|Luangkan waktu untuk belajar.|Siapkan ruang kerja untuk awal yang baru.|Periksa rincian sebelum mengonfirmasi pesanan.'
        + '|Pesanan telah diperiksa dan dikemas dengan hati-hati.|Pengingat membantu Anda mengingat tugas penting.|Informasi pelanggan diperbarui setelah pertemuan.|Laporan ini merangkum pekerjaan selama seminggu.|Rencanakan anggaran untuk setiap proyek.|Atur barang sehari-hari agar mudah ditemukan.|Panduan ini menjelaskan setiap langkah dengan jelas.|Periksa kualitas sebelum menyerahkan peralatan.|Permintaan bantuan telah diteruskan ke tim yang bertanggung jawab.|Pelatihan ini mencakup latihan praktis untuk pemula.|Daftar tugas disusun berdasarkan prioritas.|Cadangan telah dibuat setelah pembaruan terakhir.',
    ),
    th: vocabulary(
        'โครงการ|สวน|แม่น้ำ|ยามเช้า|โรงงาน|การเดินทาง|สมุดบันทึก|ท่าเรือ|ตลาด|ป่า|สตูดิโอ|ห้องสมุด',
        'ชัดเจน|ใช้งานได้จริง|เชื่อถือได้|เรียบง่าย|สดใส|เงียบสงบ|ยืดหยุ่น|ทนทาน|กะทัดรัด|สมดุล|มีประโยชน์|รอบคอบ',
        'เมาส์ไร้สาย|ที่จัดระเบียบโต๊ะทำงาน|กระเป๋าเป้เดินทาง|ขวดน้ำสเตนเลส|สมุดบันทึกกระดาษ|สมุดวางแผนโครงการ|ซอฟต์แวร์จัดการสินค้าคงคลัง|บริการแชตสำหรับทีม|หลักสูตรอบรมออนไลน์|ชุดเครื่องมือบำรุงรักษา|โคมไฟตั้งโต๊ะ|บัตรของขวัญดิจิทัล'
        + '|คีย์บอร์ดเชิงกล|ขาตั้งจอภาพ|กระเป๋าใส่แล็ปท็อป|หูฟังบลูทูธ|เสื่อโยคะ|กล่องอาหารเก็บอุณหภูมิ|เครื่องชั่งในครัว|ชุดอุปกรณ์ทำสวน|ตะเกียงตั้งแคมป์|ร่มพับ|แผนบำรุงรักษาอุปกรณ์|บริการสำรองข้อมูล',
        'พร้อมสำหรับการใช้งานในชีวิตประจำวัน|เก็บบันทึกโครงการไว้ในที่เดียว|ออกแบบมาสำหรับทีมขนาดเล็ก|ตรวจสอบความคืบหน้าก่อนเผยแพร่|จัดการการส่งสินค้าด้วยตารางเวลาที่ชัดเจน|ตัวเลือกที่ใช้งานได้จริงสำหรับพื้นที่ทำงานร่วมกัน|จัดเก็บไฟล์สำคัญอย่างระมัดระวัง|วางแผนขั้นตอนต่อไปอย่างมั่นใจ|ติดตามสินค้าคงคลังโดยไม่ต้องใช้เอกสารเพิ่มเติม|จัดสรรเวลาสำหรับการเรียนรู้|เตรียมพื้นที่ทำงานให้พร้อมสำหรับการเริ่มต้นใหม่|ตรวจสอบรายละเอียดก่อนยืนยันคำสั่งซื้อ'
        + '|ตรวจสอบและบรรจุสินค้าตามคำสั่งซื้ออย่างระมัดระวังแล้ว|การแจ้งเตือนช่วยให้ไม่ลืมงานสำคัญ|อัปเดตข้อมูลลูกค้าหลังการนัดหมายแล้ว|รายงานนี้สรุปผลงานประจำสัปดาห์|วางแผนงบประมาณสำหรับแต่ละโครงการ|จัดของใช้ประจำวันให้ค้นหาได้ง่าย|คู่มืออธิบายแต่ละขั้นตอนอย่างชัดเจน|ตรวจสอบคุณภาพก่อนส่งมอบอุปกรณ์|ส่งคำขอความช่วยเหลือไปยังทีมที่รับผิดชอบแล้ว|การฝึกอบรมมีแบบฝึกหัดภาคปฏิบัติสำหรับผู้เริ่มต้น|เรียงรายการงานตามลำดับความสำคัญ|สร้างสำเนาสำรองหลังการอัปเดตล่าสุดแล้ว',
    ),
    zh: vocabulary(
        '项目|花园|河流|清晨|工坊|旅程|笔记本|港口|市场|森林|工作室|图书馆',
        '清晰|实用|可靠|简单|明亮|安静|灵活|耐用|小巧|均衡|有用|周到',
        '无线鼠标|桌面收纳盒|旅行背包|不锈钢水瓶|纸质笔记本|项目计划本|库存管理软件|团队聊天服务|在线培训课程|维护工具套装|台灯|电子礼品卡'
        + '|机械键盘|显示器支架|笔记本电脑包|蓝牙耳机|瑜伽垫|保温饭盒|厨房秤|园艺工具套装|露营灯|折叠伞|设备维护计划|数据备份服务',
        '适合日常使用。|将项目笔记保存在同一个地方。|专为小型团队设计。|发布前检查进度。|按照明确的时间表安排配送。|共享办公空间的实用选择。|妥善保存重要文件。|从容规划下一步。|无需额外纸质记录即可跟踪库存。|留出时间学习。|整理工作空间，迎接新的开始。|确认订单前请检查详细信息。'
        + '|订单已经仔细核对并包装。|提醒功能可帮助您记住重要任务。|会面后已更新客户信息。|报告总结了本周的工作。|为每个项目制定预算。|整理日常用品，方便随时取用。|指南清楚地说明了每个步骤。|交付设备前请检查质量。|支持请求已转交给负责的团队。|培训包含适合初学者的实践练习。|任务列表已按优先级排序。|最近一次更新后已创建备份。',
    ),
    ja: vocabulary(
        'プロジェクト|庭|川|朝|工房|旅|ノート|港|市場|森|スタジオ|図書館',
        '明確|実用的|信頼できる|シンプル|明るい|静か|柔軟|丈夫|コンパクト|バランスのよい|役立つ|丁寧',
        'ワイヤレスマウス|デスク収納ボックス|旅行用リュック|ステンレスボトル|紙のノート|プロジェクト手帳|在庫管理ソフト|チーム向けチャットサービス|オンライン研修講座|メンテナンス工具セット|デスクライト|デジタルギフトカード'
        + '|メカニカルキーボード|モニタースタンド|ノートパソコン用バッグ|Bluetoothヘッドホン|ヨガマット|保温ランチボックス|キッチンスケール|園芸工具セット|キャンプ用ランタン|折りたたみ傘|設備保守プラン|データバックアップサービス',
        '毎日の利用に適しています。|プロジェクトのメモを一か所にまとめます。|小規模なチーム向けに設計されています。|公開前に進捗を確認してください。|明確なスケジュールで配送を管理します。|共有ワークスペースに便利な選択肢です。|重要なファイルを大切に保管してください。|次のステップを着実に計画しましょう。|余分な書類を増やさずに在庫を把握できます。|学びの時間を確保しましょう。|新たなスタートに向けて作業環境を整えます。|注文を確定する前に詳細を確認してください。'
        + '|注文内容を確認し、丁寧に梱包しました。|リマインダーで重要な作業のやり忘れを防ぎます。|面談後に顧客情報を更新しました。|この報告書は一週間の業務をまとめたものです。|プロジェクトごとに予算を立てましょう。|日用品を取り出しやすい場所に整理します。|ガイドでは各手順をわかりやすく説明しています。|機器を引き渡す前に品質を確認してください。|サポート依頼を担当チームに転送しました。|研修には初心者向けの実践演習が含まれます。|作業一覧は優先度順に並んでいます。|最新の更新後にバックアップを作成しました。',
    ),
    ko: vocabulary(
        '프로젝트|정원|강|아침|작업실|여행|공책|항구|시장|숲|스튜디오|도서관',
        '명확한|실용적인|믿을 수 있는|간단한|밝은|조용한|유연한|튼튼한|아담한|균형 잡힌|유용한|세심한',
        '무선 마우스|책상 정리함|여행용 배낭|스테인리스 물병|종이 공책|프로젝트 플래너|재고 관리 소프트웨어|팀 채팅 서비스|온라인 교육 과정|유지 보수 공구 세트|책상 스탠드|디지털 기프트 카드'
        + '|기계식 키보드|모니터 받침대|노트북 가방|블루투스 헤드폰|요가 매트|보온 도시락|주방 저울|원예 도구 세트|캠핑 랜턴|접이식 우산|장비 유지 보수 요금제|데이터 백업 서비스',
        '일상에서 사용하기 좋습니다.|프로젝트 메모를 한곳에 모아 두세요.|소규모 팀을 위해 설계되었습니다.|게시하기 전에 진행 상황을 확인하세요.|명확한 일정에 따라 배송을 관리하세요.|공유 업무 공간에 실용적인 선택입니다.|중요한 파일을 안전하게 보관하세요.|다음 단계를 차근차근 계획하세요.|별도의 서류 없이 재고를 확인할 수 있습니다.|학습할 시간을 마련하세요.|새로운 시작을 위해 작업 공간을 정리하세요.|주문을 확정하기 전에 세부 정보를 확인하세요.'
        + '|주문을 확인하고 정성껏 포장했습니다.|알림으로 중요한 업무를 잊지 않도록 도와드립니다.|미팅 후 고객 정보를 업데이트했습니다.|이 보고서는 한 주 동안의 업무를 요약합니다.|프로젝트마다 예산을 세우세요.|일상용품을 쉽게 찾을 수 있도록 정리하세요.|안내서가 각 단계를 알기 쉽게 설명합니다.|장비를 인도하기 전에 품질을 확인하세요.|지원 요청을 담당 팀에 전달했습니다.|교육에는 초보자를 위한 실습이 포함됩니다.|작업 목록은 우선순위에 따라 정렬되어 있습니다.|최근 업데이트 후 백업을 만들었습니다.',
    ),
    ar: vocabulary(
        'مشروع|حديقة|نهر|صباح|ورشة|رحلة|دفتر|ميناء|سوق|غابة|استوديو|مكتبة',
        'واضح|عملي|موثوق|بسيط|مشرق|هادئ|مرن|متين|صغير|متوازن|مفيد|مدروس',
        'فأرة لاسلكية|منظم مكتب|حقيبة ظهر للسفر|قارورة ماء من الفولاذ المقاوم للصدأ|دفتر ملاحظات ورقي|دفتر تخطيط المشاريع|برنامج لإدارة المخزون|خدمة محادثة للفرق|دورة تدريبية عبر الإنترنت|مجموعة أدوات للصيانة|مصباح مكتب|بطاقة هدايا رقمية'
        + '|لوحة مفاتيح ميكانيكية|حامل شاشة|حقيبة حاسوب محمول|سماعات بلوتوث|حصيرة يوغا|علبة طعام معزولة حراريًا|ميزان مطبخ|مجموعة أدوات للبستنة|فانوس تخييم|مظلة قابلة للطي|خطة صيانة المعدات|خدمة النسخ الاحتياطي للبيانات',
        'جاهز للاستخدام اليومي.|احتفظ بملاحظات المشروع في مكان واحد.|مصمم للفرق الصغيرة.|راجع التقدم قبل النشر.|نظم عمليات التسليم وفق جداول واضحة.|خيار عملي لمساحات العمل المشتركة.|احفظ الملفات المهمة بعناية.|خطط للخطوة التالية بثقة.|تابع المخزون دون معاملات ورقية إضافية.|خصص وقتًا للتعلم.|جهز مساحة العمل لبداية جديدة.|تحقق من التفاصيل قبل تأكيد الطلب.'
        + '|تم فحص الطلب وتغليفه بعناية.|تساعدك التذكيرات على عدم نسيان المهام المهمة.|تم تحديث بيانات العميل بعد الموعد.|يلخص التقرير أعمال الأسبوع.|ضع ميزانية لكل مشروع.|رتب الأغراض اليومية ليسهل العثور عليها.|يشرح الدليل كل خطوة بوضوح.|تحقق من الجودة قبل تسليم المعدات.|تم تحويل طلب الدعم إلى الفريق المسؤول.|يتضمن التدريب تمارين عملية للمبتدئين.|قائمة المهام مرتبة حسب الأولوية.|تم إنشاء نسخة احتياطية بعد آخر تحديث.',
    ),
});

/** Unknown, legacy, or malformed locale values consistently use general English. */
export function sampleLocaleVocabulary(locale = 'en') {
    const language = typeof locale === 'string' ? locale.trim().toLowerCase().split(/[-_]/)[0] : 'en';
    return Object.hasOwn(LANGUAGES, language) ? LANGUAGES[language] : LANGUAGES.en;
}
